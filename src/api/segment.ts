/**
 * Segments (phase 1): every report limited to the visitors who match one value, such as
 * country US or path /pricing. Read from raw partitions only, so a filtered report covers
 * the last few days. Rollups hold no visitor-level link, so longer ranges need 2-D rollups.
 */

import type { Env, Site } from '../lib/types';
import { dayFromSuffix, listEventPartitions, partitionTables, suffixFromDay } from '../lib/partitions';
import { errorResponse } from '../lib/utils';
import { bucket, fillDays, type Range } from './queries';
import { rolledBreakdown, rolledTotals, type RolledCoverage } from './segment-rolled';

export interface Segment {
  dim: string;
  value: string;
}

/** Dimension name to the column of the visit table that holds it. */
const VISIT_COLUMNS: Record<string, string> = {
  channel: 'channel',
  source: 'source',
  medium: 'medium',
  campaign: 'campaign',
  entry: 'entry_path',
  ref_host: 'ref_host',
  country: 'country',
  lang: 'lang',
  device: 'device',
  browser: 'browser',
  os: 'os',
};
/** Dimensions that live on events: the visitor matches when they had one. */
const EVENT_DIMS = new Set(['path', 'event']);
export const SEGMENT_DIMS = [...Object.keys(VISIT_COLUMNS), ...EVENT_DIMS];
const MAX_VALUE_LENGTH = 200;

/** Reads `filter=dim:value`. Null when absent, a 400 response when malformed. */
export function parseSegment(url: URL): Segment | null | Response {
  const raw = url.searchParams.get('filter');
  if (!raw) return null;
  const cut = raw.indexOf(':');
  const dim = cut > 0 ? raw.slice(0, cut) : '';
  const value = cut > 0 ? raw.slice(cut + 1) : '';
  if (!SEGMENT_DIMS.includes(dim) || !value || value.length > MAX_VALUE_LENGTH) {
    return errorResponse('invalid_filter', `filter must be dim:value, where dim is one of ${SEGMENT_DIMS.join(', ')}`, 400);
  }
  return { dim, value };
}

/** SQL that is true for the vh column of an event or visit row belonging to the segment. */
function member(seg: Segment, ev: string, vis: string): { sql: string; binds: Array<string | number> } {
  const column = VISIT_COLUMNS[seg.dim];
  if (column) return { sql: `vh IN (SELECT vh FROM ${vis} WHERE sid = ? AND ${column} = ?)`, binds: [0, seg.value] };
  if (seg.dim === 'path') return { sql: `vh IN (SELECT vh FROM ${ev} WHERE sid = ? AND k = 0 AND path = ?)`, binds: [0, seg.value] };
  return { sql: `vh IN (SELECT vh FROM ${ev} WHERE sid = ? AND k IN (1, 2) AND name = ?)`, binds: [0, seg.value] };
}

/** Binds with the site id filled in where member() left a 0. */
function withSid(sid: number, binds: Array<string | number>): Array<string | number> {
  return binds.map((value, index) => (index === 0 ? sid : value));
}

async function rawDays(env: Env, range: Range): Promise<Array<{ day: string; ev: string; vis: string }>> {
  const start = suffixFromDay(range.from);
  const end = suffixFromDay(range.to);
  return (await listEventPartitions(env.INGEST))
    .filter((suffix) => suffix >= start && suffix <= end)
    .sort()
    .map((suffix) => ({ day: dayFromSuffix(suffix), ...partitionTables(suffix) }));
}

export interface SegmentNote {
  dim: string;
  value: string;
  /** First day with data behind the numbers, or null when none. */
  covered_from: string | null;
  /** True when the range reaches back past that day. */
  partial: boolean;
  /** True when older days keep only the biggest values and this value was not among them on some day, so it may read low. */
  capped: boolean;
}

function note(seg: Segment, range: Range, days: Array<{ day: string }>, rolled: RolledCoverage = { days: [], capped: false }): SegmentNote {
  const first = [...days.map((d) => d.day), ...rolled.days].sort()[0] ?? null;
  return { dim: seg.dim, value: seg.value, covered_from: first, partial: first == null || first > range.from, capped: rolled.capped };
}

const liveSet = (days: Array<{ day: string }>) => new Set(days.map((d) => d.day));

interface DayTotals { pv: number; events: number; visitors: number; conversions: number; converters: number; value_x100: number }

async function dayTotals(env: Env, sid: number, seg: Segment, table: { ev: string; vis: string }): Promise<DayTotals> {
  const m = member(seg, table.ev, table.vis);
  const row = await env.INGEST.prepare(`
    SELECT COALESCE(SUM(CASE WHEN k = 0 THEN 1 ELSE 0 END), 0) AS pv,
           COALESCE(SUM(CASE WHEN k = 1 THEN 1 ELSE 0 END), 0) AS events,
           COUNT(DISTINCT vh) AS visitors,
           COALESCE(SUM(CASE WHEN goal_id IS NOT NULL THEN 1 ELSE 0 END), 0) AS conversions,
           COUNT(DISTINCT CASE WHEN goal_id IS NOT NULL THEN vh END) AS converters,
           COALESCE(SUM(value_x100), 0) AS value_x100
    FROM ${table.ev}
    WHERE sid = ? AND ${m.sql}
  `).bind(sid, ...withSid(sid, m.binds)).first<DayTotals>();
  return {
    pv: Number(row?.pv) || 0, events: Number(row?.events) || 0, visitors: Number(row?.visitors) || 0,
    conversions: Number(row?.conversions) || 0, converters: Number(row?.converters) || 0, value_x100: Number(row?.value_x100) || 0,
  };
}

/** Visitors are summed over days like the rollups do: the visitor hash changes every day, so a person on two days counts twice by design. */
export async function segmentSummary(env: Env, site: Site, range: Range, seg: Segment) {
  const days = await rawDays(env, range);
  const sum = { pv: 0, events: 0, visitors: 0, conversions: 0, value_x100: 0 };
  for (const day of days) {
    const t = await dayTotals(env, site.sid, seg, day);
    sum.pv += t.pv; sum.events += t.events; sum.visitors += t.visitors; sum.conversions += t.conversions; sum.value_x100 += t.value_x100;
  }
  const rolled = await rolledTotals(env, site.sid, seg, range, liveSet(days));
  for (const t of rolled.byDay.values()) {
    sum.pv += t.pv; sum.events += t.events; sum.visitors += t.visitors; sum.conversions += t.conversions; sum.value_x100 += t.value_x100;
  }
  const revenue = sum.value_x100 / 100;
  const currency = (site.reporting_currency || site.currency || 'USD').toUpperCase();
  const none = { visitors: null, pv: null, events: null, conversions: null, revenue: null };
  return {
    visitors: sum.visitors, pv: sum.pv, events: sum.events, conversions: sum.conversions,
    revenue, reporting_currency: currency, reporting_revenue: revenue,
    previous: { visitors: 0, pv: 0, events: 0, conversions: 0, revenue: 0 },
    delta: none,
    sessions: null,
    filter: note(seg, range, days, rolled.coverage),
  };
}

export async function segmentTimeseries(env: Env, site: Site, range: Range, seg: Segment, metric: string, grain: string) {
  const days = await rawDays(env, range);
  const values: Array<{ day: string; value: number }> = [];
  for (const day of days) {
    const t = await dayTotals(env, site.sid, seg, day);
    const value = metric === 'visitors' ? t.visitors : metric === 'events' ? t.events : metric === 'revenue' ? t.value_x100 / 100 : t.pv;
    values.push({ day: day.day, value });
  }
  const rolled = await rolledTotals(env, site.sid, seg, range, liveSet(days));
  for (const [day, t] of rolled.byDay) {
    values.push({ day, value: metric === 'visitors' ? t.visitors : metric === 'events' ? t.events : metric === 'revenue' ? t.value_x100 / 100 : t.pv });
  }
  values.sort((a, b) => (a.day < b.day ? -1 : 1));
  // The hour grain is not available for a segment, so it falls back to days.
  const filled = fillDays(range.from, range.to, values);
  return { points: bucket(filled, grain === 'hour' ? 'day' : grain), filter: note(seg, range, days, rolled.coverage) };
}

export async function segmentBreakdown(env: Env, site: Site, range: Range, seg: Segment, dim: string, limit: number) {
  const days = await rawDays(env, range);
  const totals = new Map<string, { k: string; pv: number; visitors: number; events: number }>();
  const add = (k: string, pv: number, visitors: number, events: number) => {
    if (!k) return;
    const current = totals.get(k) || { k, pv: 0, visitors: 0, events: 0 };
    current.pv += Number(pv) || 0; current.visitors += Number(visitors) || 0; current.events += Number(events) || 0;
    totals.set(k, current);
  };
  for (const day of days) {
    const m = member(seg, day.ev, day.vis);
    const binds = [site.sid, ...withSid(site.sid, m.binds)];
    if (dim === 'path' || dim === 'event') {
      const column = dim === 'path' ? 'path' : 'name';
      const rows = await env.INGEST.prepare(`
        SELECT ${column} AS k, SUM(CASE WHEN k = 0 THEN 1 ELSE 0 END) AS pv, COUNT(DISTINCT vh) AS visitors,
               SUM(CASE WHEN k = 1 THEN 1 ELSE 0 END) AS events
        FROM ${day.ev}
        WHERE sid = ? AND ${m.sql} ${dim === 'event' ? 'AND k IN (1, 2) AND name IS NOT NULL' : ''}
        GROUP BY ${column}
      `).bind(...binds).all<{ k: string; pv: number; visitors: number; events: number }>();
      for (const row of rows.results) add(row.k, row.pv, row.visitors, row.events);
    } else {
      const column = VISIT_COLUMNS[dim === 'entry' ? 'entry' : dim];
      if (!column) return errorResponse('invalid_dim', 'Unknown breakdown', 400);
      const rows = await env.INGEST.prepare(`
        SELECT v.${column} AS k, COUNT(*) AS visitors, COALESCE(SUM(e.pv), 0) AS pv, COALESCE(SUM(e.events), 0) AS events
        FROM ${day.vis} v
        LEFT JOIN (SELECT vh, SUM(CASE WHEN k = 0 THEN 1 ELSE 0 END) AS pv, SUM(CASE WHEN k = 1 THEN 1 ELSE 0 END) AS events
                   FROM ${day.ev} WHERE sid = ? GROUP BY vh) e ON e.vh = v.vh
        WHERE v.sid = ? AND v.${m.sql}
        GROUP BY v.${column}
      `).bind(site.sid, ...binds).all<{ k: string; pv: number; visitors: number; events: number }>();
      for (const row of rows.results) add(row.k, row.pv, row.visitors, row.events);
    }
  }
  const rolled = await rolledBreakdown(env, site.sid, seg, range, liveSet(days), dim);
  for (const row of rolled?.rows ?? []) add(row.k, row.pv, row.visitors, row.events);
  const rows = [...totals.values()].sort((a, b) => b.pv - a.pv || b.visitors - a.visitors).slice(0, limit);
  return { rows, filter: note(seg, range, days, rolled?.coverage) };
}

export async function segmentSources(env: Env, site: Site, range: Range, seg: Segment, level: string) {
  if (!['channel', 'source', 'campaign'].includes(level)) {
    return errorResponse('invalid_level', 'level must be channel, source, or campaign', 400);
  }
  const days = await rawDays(env, range);
  const merged = new Map<string, { channel: string; source: string; medium: string; campaign: string; visitors: number; pv: number; converters: number; conversions: number; value_x100: number }>();
  for (const day of days) {
    const m = member(seg, day.ev, day.vis);
    const rows = await env.INGEST.prepare(`
      SELECT v.channel AS channel, COALESCE(v.source, '') AS source, COALESCE(v.medium, '') AS medium, COALESCE(v.campaign, '') AS campaign,
             COUNT(*) AS visitors, COALESCE(SUM(e.pv), 0) AS pv, COALESCE(SUM(CASE WHEN e.conversions > 0 THEN 1 ELSE 0 END), 0) AS converters,
             COALESCE(SUM(e.conversions), 0) AS conversions, COALESCE(SUM(e.value_x100), 0) AS value_x100
      FROM ${day.vis} v
      LEFT JOIN (SELECT vh, SUM(CASE WHEN k = 0 THEN 1 ELSE 0 END) AS pv,
                        SUM(CASE WHEN goal_id IS NOT NULL THEN 1 ELSE 0 END) AS conversions,
                        COALESCE(SUM(value_x100), 0) AS value_x100
                 FROM ${day.ev} WHERE sid = ? GROUP BY vh) e ON e.vh = v.vh
      WHERE v.sid = ? AND v.${m.sql}
      GROUP BY 1, 2, 3, 4
    `).bind(site.sid, site.sid, ...withSid(site.sid, m.binds)).all<{ channel: string; source: string; medium: string; campaign: string; visitors: number; pv: number; converters: number; conversions: number; value_x100: number }>();
    for (const row of rows.results) {
      const key = level === 'channel' ? row.channel : level === 'source' ? `${row.channel}\t${row.source}\t${row.medium}` : `${row.channel}\t${row.source}\t${row.medium}\t${row.campaign}`;
      const current = merged.get(key) || {
        channel: row.channel, source: level === 'channel' ? '' : row.source, medium: level === 'channel' ? '' : row.medium,
        campaign: level === 'campaign' ? row.campaign : '', visitors: 0, pv: 0, converters: 0, conversions: 0, value_x100: 0,
      };
      current.visitors += Number(row.visitors) || 0; current.pv += Number(row.pv) || 0;
      current.converters += Number(row.converters) || 0; current.conversions += Number(row.conversions) || 0;
      current.value_x100 += Number(row.value_x100) || 0;
      merged.set(key, current);
    }
  }
  let rolled: RolledCoverage | undefined;
  if (level === 'channel') {
    const fromRollup = await rolledBreakdown(env, site.sid, seg, range, liveSet(days), 'channel');
    rolled = fromRollup?.coverage;
    for (const row of fromRollup?.rows ?? []) {
      const current = merged.get(row.k) || { channel: row.k, source: '', medium: '', campaign: '', visitors: 0, pv: 0, converters: 0, conversions: 0, value_x100: 0 };
      current.visitors += row.visitors; current.pv += row.pv; current.converters += row.converters;
      current.conversions += row.conversions; current.value_x100 += row.value_x100;
      merged.set(row.k, current);
    }
  }
  const rows = [...merged.values()].map((row) => {
    const revenue = row.value_x100 / 100;
    return {
      channel: row.channel, source: row.source, medium: row.medium, campaign: row.campaign,
      visitors: row.visitors, pv: row.pv, converters: row.converters,
      conv_rate: row.visitors ? row.converters / row.visitors : 0,
      conversions: row.conversions, value: revenue, revenue_per_visitor: row.visitors ? revenue / row.visitors : 0,
    };
  }).sort((a, b) => b.visitors - a.visitors);
  return { rows, filter: note(seg, range, days, rolled) };
}
