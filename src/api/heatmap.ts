/**
 * Aggregate click heat (page-relative grid, split by device class) and scroll depth.
 * No screenshots, no replay, no raw coordinates.
 */

import type { Env, Site } from '../lib/types';
import { errorResponse, getLocalDate } from '../lib/utils';
import { shiftDate } from '../lib/dates';
import { listEventPartitions, partitionTables, suffixFromDay } from '../lib/partitions';

export const HEAT_GRID = 12;
/** Paths kept per day when a day is rolled up, ranked by clicks. */
export const HEAT_PATHS_PER_DAY = 100;
/** Most days one request may cover. */
export const HEAT_MAX_DAYS = 31;
/** Rows read from one raw day. Hitting it sets `truncated` instead of dropping data silently. */
const RAW_ROW_LIMIT = 20000;

export type HeatDevice = 'mobile' | 'tablet' | 'desktop';
const LETTER: Record<string, HeatDevice> = { m: 'mobile', t: 'tablet', d: 'desktop' };
const DEVICES: HeatDevice[] = ['mobile', 'tablet', 'desktop'];

/** device is '' for the old viewport-relative names that had no device letter. */
export function parseHeatName(name: string): { gx: number; gy: number; device: HeatDevice | '' } | null {
  const match = /^hm\.(\d{1,2})\.(\d{1,2})(?:\.([mtd]))?$/.exec(name);
  if (!match) return null;
  const gx = Number(match[1]);
  const gy = Number(match[2]);
  if (!Number.isInteger(gx) || !Number.isInteger(gy)) return null;
  if (gx < 0 || gy < 0 || gx >= HEAT_GRID || gy >= HEAT_GRID) return null;
  return { gx, gy, device: (match[3] ? LETTER[match[3]] : '') as HeatDevice | '' };
}

export function parseScrollName(name: string): number | null {
  const match = /^scroll\.(25|50|75|100)$/.exec(name);
  if (!match) return null;
  return Number(match[1]);
}

export function parseHeatQuery(url: URL, site: Site, nowSec = Math.floor(Date.now() / 1000)) {
  const today = getLocalDate(nowSec, site.tz);
  const day = url.searchParams.get('day');
  const to = url.searchParams.get('to') || day || today;
  const from = url.searchParams.get('from') || day || to;
  const date = /^\d{4}-\d{2}-\d{2}$/;
  if (!date.test(from) || !date.test(to)) return errorResponse('invalid_day', 'from and to must be YYYY-MM-DD', 400);
  if (from > to) return errorResponse('invalid_range', 'from must not be after to', 400);
  if (shiftDate(from, HEAT_MAX_DAYS) <= to) {
    return errorResponse('range_too_long', `At most ${HEAT_MAX_DAYS} days per request`, 400);
  }
  const path = url.searchParams.get('path') || undefined;
  if (path && (!path.startsWith('/') || path.length > 256)) {
    return errorResponse('invalid_path', 'path must start with /', 400);
  }
  const deviceParam = url.searchParams.get('device') || 'all';
  if (deviceParam !== 'all' && !DEVICES.includes(deviceParam as HeatDevice)) {
    return errorResponse('invalid_device', 'device must be all, mobile, tablet or desktop', 400);
  }
  return { from, to, path, device: deviceParam as HeatDevice | 'all' };
}

interface DayData {
  cells: Array<{ path: string; device: HeatDevice | ''; gx: number; gy: number; clicks: number }>;
  scrolls: Array<{ path: string; depth: number; events: number }>;
  pageviews: Array<{ path: string; pv: number }>;
  raw: boolean;
  truncated: boolean;
}

async function rawDay(env: Env, site: Site, day: string, path: string | undefined): Promise<DayData> {
  const { ev } = partitionTables(suffixFromDay(day));
  const rows = await env.INGEST.prepare(`
    SELECT name, path, COUNT(*) AS n
    FROM ${ev}
    WHERE sid = ? AND k IN (1, 2) AND name IS NOT NULL
      AND (name LIKE 'hm.%' OR name LIKE 'scroll.%')
      AND (? IS NULL OR path = ?)
    GROUP BY name, path
    ORDER BY n DESC
    LIMIT ${RAW_ROW_LIMIT}
  `).bind(site.sid, path ?? null, path ?? null).all<{ name: string; path: string; n: number }>();
  const out: DayData = { cells: [], scrolls: [], pageviews: [], raw: true, truncated: rows.results.length >= RAW_ROW_LIMIT };
  for (const row of rows.results) {
    const heat = parseHeatName(row.name);
    if (heat) {
      out.cells.push({ path: row.path, device: heat.device, gx: heat.gx, gy: heat.gy, clicks: row.n });
      continue;
    }
    const depth = parseScrollName(row.name);
    if (depth != null) out.scrolls.push({ path: row.path, depth, events: row.n });
  }
  const views = await env.INGEST.prepare(`
    SELECT path, COUNT(*) AS pv FROM ${ev}
    WHERE sid = ? AND k = 0 AND (? IS NULL OR path = ?)
    GROUP BY path
  `).bind(site.sid, path ?? null, path ?? null).all<{ path: string; pv: number }>();
  out.pageviews = views.results;
  return out;
}

/** All rolled-up days in the range, in three queries however long the range is. Raw days are skipped. */
async function rolledDays(env: Env, site: Site, range: { from: string; to: string }, skip: Set<string>, path: string | undefined): Promise<DayData> {
  const p = path ?? null;
  const [heat, scroll, views] = await Promise.all([
    env.CORE.prepare(`
      SELECT day, path, device, gx, gy, clicks FROM heat_daily
      WHERE sid = ? AND day >= ? AND day <= ? AND (? IS NULL OR path = ?)
    `).bind(site.sid, range.from, range.to, p, p).all<{ day: string; path: string; device: HeatDevice | ''; gx: number; gy: number; clicks: number }>(),
    env.CORE.prepare(`
      SELECT day, path, depth, events FROM scroll_daily
      WHERE sid = ? AND day >= ? AND day <= ? AND (? IS NULL OR path = ?)
    `).bind(site.sid, range.from, range.to, p, p).all<{ day: string; path: string; depth: number; events: number }>(),
    env.CORE.prepare(`
      SELECT day, k AS path, pv FROM stats_daily
      WHERE sid = ? AND day >= ? AND day <= ? AND dim = 'path' AND (? IS NULL OR k = ?)
    `).bind(site.sid, range.from, range.to, p, p).all<{ day: string; path: string; pv: number }>(),
  ]);
  const keep = <T extends { day: string }>(rows: T[]) => rows.filter((row) => !skip.has(row.day));
  return { cells: keep(heat.results), scrolls: keep(scroll.results), pageviews: keep(views.results), raw: false, truncated: false };
}

export async function heatmapForRange(
  env: Env,
  site: Site,
  range: { from: string; to: string },
  pathFilter?: string,
  device: HeatDevice | 'all' = 'all'
) {
  const live = new Set(await listEventPartitions(env.INGEST));
  // Raw partitions exist for only a few recent days, so they are read one by one. Every other
  // day comes from the rollups in three queries for the whole range. That keeps a 31-day request
  // to about ten D1 queries, well under the per-request limit on the free plan.
  const rawList: string[] = [];
  let hasRolled = false;
  for (let day = range.from; day <= range.to; day = shiftDate(day, 1)) {
    if (live.has(suffixFromDay(day))) rawList.push(day);
    else hasRolled = true;
  }
  const days: DayData[] = await Promise.all(rawList.map((day) => rawDay(env, site, day, pathFilter)));
  if (hasRolled) days.push(await rolledDays(env, site, range, new Set(rawList), pathFilter));

  // Which path to draw: the filter, or the one with the most heat and scroll events.
  const pathCounts = new Map<string, number>();
  for (const data of days) {
    for (const row of data.cells) pathCounts.set(row.path, (pathCounts.get(row.path) || 0) + row.clicks);
    for (const row of data.scrolls) pathCounts.set(row.path, (pathCounts.get(row.path) || 0) + row.events);
  }
  const focusPath = pathFilter || [...pathCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || '/';

  const cells = new Map<string, number>();
  const scrolls = new Map<number, number>();
  const devices: Record<HeatDevice, number> = { mobile: 0, tablet: 0, desktop: 0 };
  let legacy = 0;
  let pageviews = 0;
  for (const data of days) {
    for (const row of data.cells) {
      if (row.path !== focusPath) continue;
      if (!row.device) {
        legacy += row.clicks;
        continue;
      }
      devices[row.device] += row.clicks;
      if (device !== 'all' && row.device !== device) continue;
      const key = `${row.gx}\t${row.gy}`;
      cells.set(key, (cells.get(key) || 0) + row.clicks);
    }
    for (const row of data.scrolls) {
      if (row.path === focusPath) scrolls.set(row.depth, (scrolls.get(row.depth) || 0) + row.events);
    }
    for (const row of data.pageviews) {
      if (row.path === focusPath) pageviews += row.pv;
    }
  }

  const grid: Array<{ gx: number; gy: number; clicks: number }> = [];
  let max = 0;
  for (const [key, clicks] of cells) {
    const [gx, gy] = key.split('\t');
    max = Math.max(max, clicks);
    grid.push({ gx: Number(gx), gy: Number(gy), clicks });
  }

  const sawRaw = days.some((d) => d.raw);
  const sawRollup = days.some((d) => !d.raw);
  const domains = JSON.parse(site.domains || '[]') as string[];
  return {
    day: range.to,
    from: range.from,
    to: range.to,
    host: domains[0] || '',
    path: focusPath,
    device,
    grid_size: HEAT_GRID,
    source: sawRaw && sawRollup ? 'mixed' : sawRaw ? 'raw' : 'rollup',
    truncated: days.some((d) => d.truncated),
    max_clicks: max,
    cells: grid.sort((a, b) => b.clicks - a.clicks),
    devices,
    legacy_clicks: legacy,
    pageviews,
    scroll_depth: [25, 50, 75, 100].map((depth) => {
      const events = scrolls.get(depth) || 0;
      return { depth, events, pct: pageviews ? Math.round((events / pageviews) * 1000) / 1000 : 0 };
    }),
    paths: [...pathCounts.entries()]
      .map(([path, events]) => ({ path, events }))
      .sort((a, b) => b.events - a.events)
      .slice(0, 40),
  };
}
