/**
 * Attention signals: busy pages where few readers get halfway down.
 * Read from the daily rollups only, so today and any day not yet closed are not counted.
 */

import type { Env, Site } from '../lib/types';
import type { Range } from './queries';

/** A page needs this many views in the range before it can be flagged. */
export const MIN_VIEWS_TO_FLAG = 50;
/** Pages that fit the window send no scroll events. Without this many 25% events the page is not treated as long. */
export const MIN_SCROLL_EVENTS = 20;
/** Flag a page when fewer than this share of its views reach 50%. */
export const FLAG_BELOW_REACH = 0.2;
const MAX_PAGES = 10;

export interface AttentionPage {
  path: string;
  views: number;
  /** Views that scrolled to 25% and to 50%. */
  reached_25: number;
  reached_50: number;
  /** reached_50 / views, 0 to 1. */
  reach_50: number;
}

export async function scrollAttention(env: Env, site: Site, range: Range): Promise<{ pages: AttentionPage[] }> {
  const [scroll, views] = await Promise.all([
    env.CORE.prepare(`
      SELECT path, depth, SUM(events) AS events FROM scroll_daily
      WHERE sid = ? AND day >= ? AND day <= ? AND depth IN (25, 50)
      GROUP BY path, depth
    `).bind(site.sid, range.from, range.to).all<{ path: string; depth: number; events: number }>(),
    env.CORE.prepare(`
      SELECT k AS path, SUM(pv) AS pv FROM stats_daily
      WHERE sid = ? AND day >= ? AND day <= ? AND dim = 'path'
      GROUP BY k
      ORDER BY pv DESC, k
      LIMIT 500
    `).bind(site.sid, range.from, range.to).all<{ path: string; pv: number }>(),
  ]);

  const reached = new Map<string, { r25: number; r50: number }>();
  for (const row of scroll.results) {
    const entry = reached.get(row.path) || { r25: 0, r50: 0 };
    if (row.depth === 25) entry.r25 = Number(row.events) || 0;
    if (row.depth === 50) entry.r50 = Number(row.events) || 0;
    reached.set(row.path, entry);
  }

  const pages: AttentionPage[] = [];
  for (const row of views.results) {
    const pv = Number(row.pv) || 0;
    const entry = reached.get(row.path);
    if (pv < MIN_VIEWS_TO_FLAG || !entry || entry.r25 < MIN_SCROLL_EVENTS) continue;
    const reach = Math.min(1, entry.r50 / pv);
    if (reach >= FLAG_BELOW_REACH) continue;
    pages.push({ path: row.path, views: pv, reached_25: entry.r25, reached_50: entry.r50, reach_50: Math.round(reach * 1000) / 1000 });
  }
  pages.sort((a, b) => b.views - a.views || a.path.localeCompare(b.path));
  return { pages: pages.slice(0, MAX_PAGES) };
}
