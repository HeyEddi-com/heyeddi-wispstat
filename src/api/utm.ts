/**
 * Read models for UTM arguments and event properties. A day reads, in order:
 * the raw partition while it exists, the daily rollup, then (UTM only) sources_daily
 * for days closed before utm_args_daily existed, with blank content and term.
 */

import type { Env, Site } from '../lib/types';
import { shiftDate } from '../lib/dates';
import { listEventPartitions, suffixFromDay } from '../lib/partitions';
import { propRowsForDay, utmArgRowsForDay } from '../cron/utm';
import { linkTraffic, mergeUtmArgs, type UtmArgRow, type UtmLinkFields } from '../lib/utm';
import type { Range } from './queries';

function daysOf(range: Range): string[] {
  const days: string[] = [];
  for (let day = range.from; day <= range.to && days.length < 400; day = shiftDate(day, 1)) days.push(day);
  return days;
}

export async function utmArgs(env: Env, site: Site, range: Range): Promise<UtmArgRow[]> {
  const live = new Set(await listEventPartitions(env.INGEST));
  const stored = await env.CORE.prepare(`
    SELECT day, source, medium, campaign, content, term, visitors, pv FROM utm_args_daily
    WHERE sid = ? AND day >= ? AND day <= ?
  `).bind(site.sid, range.from, range.to).all<UtmArgRow & { day: string }>();
  const storedByDay = new Map<string, UtmArgRow[]>();
  for (const row of stored.results) storedByDay.set(row.day, [...(storedByDay.get(row.day) || []), row]);

  const legacy = await env.CORE.prepare(`
    SELECT day, source, medium, campaign, visitors, pv FROM sources_daily
    WHERE sid = ? AND day >= ? AND day <= ?
  `).bind(site.sid, range.from, range.to).all<{ day: string; source: string; medium: string; campaign: string; visitors: number; pv: number }>();
  const legacyByDay = new Map<string, UtmArgRow[]>();
  for (const row of legacy.results) {
    legacyByDay.set(row.day, [
      ...(legacyByDay.get(row.day) || []),
      { source: row.source || '', medium: row.medium || '', campaign: row.campaign || '', content: '', term: '', visitors: row.visitors, pv: row.pv },
    ]);
  }

  const rows: UtmArgRow[] = [];
  for (const day of daysOf(range)) {
    if (live.has(suffixFromDay(day))) rows.push(...(await utmArgRowsForDay(env, site.sid, day)));
    else if (storedByDay.has(day)) rows.push(...storedByDay.get(day)!);
    else rows.push(...(legacyByDay.get(day) || []));
  }
  return mergeUtmArgs(rows);
}

/** Saved links with the traffic that matches every UTM value each link sets. */
export async function utmLinksWithTraffic<T extends UtmLinkFields>(env: Env, site: Site, range: Range, links: T[]) {
  const rows = await utmArgs(env, site, range);
  return links.map((link) => ({ ...link, ...linkTraffic(link, rows) }));
}

export interface PropertyReportRow {
  event: string;
  key: string;
  value: string;
  visitors: number;
  value_total: number;
}

export async function properties(env: Env, site: Site, range: Range): Promise<PropertyReportRow[]> {
  const live = new Set(await listEventPartitions(env.INGEST));
  const stored = await env.CORE.prepare(`
    SELECT day, event, key, value, converters AS visitors, value_x100 FROM props_daily
    WHERE sid = ? AND day >= ? AND day <= ?
  `).bind(site.sid, range.from, range.to).all<{ day: string; event: string; key: string; value: string; visitors: number; value_x100: number }>();
  const storedByDay = new Map<string, typeof stored.results>();
  for (const row of stored.results) storedByDay.set(row.day, [...(storedByDay.get(row.day) || []), row]);

  const merged = new Map<string, PropertyReportRow>();
  const add = (row: { event: string; key: string; value: string; visitors: number; value_x100: number }) => {
    const id = [row.event, row.key, row.value].join('\t');
    const current = merged.get(id) || { event: row.event, key: row.key, value: row.value, visitors: 0, value_total: 0 };
    // Visitors are summed across days, so a visitor who returns on another day counts twice.
    current.visitors += row.visitors;
    current.value_total += row.value_x100 / 100;
    merged.set(id, current);
  };
  for (const day of daysOf(range)) {
    if (live.has(suffixFromDay(day))) (await propRowsForDay(env, site.sid, day)).forEach(add);
    else (storedByDay.get(day) || []).forEach(add);
  }
  return [...merged.values()].sort((a, b) =>
    a.event.localeCompare(b.event) || a.key.localeCompare(b.key) || a.value.localeCompare(b.value));
}
