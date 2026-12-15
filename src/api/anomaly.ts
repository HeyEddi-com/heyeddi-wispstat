/**
 * Anomaly callouts: a day far from the average of the same weekday in the 4 weeks before it,
 * with the referrers that explain most of the gap. Read from daily rollups only.
 */

import type { Env, Site } from '../lib/types';
import { shiftDate } from '../lib/dates';
import type { Range } from './queries';

/** Relative distance from the baseline that counts as an anomaly. */
export const ANOMALY_THRESHOLD = 0.3;
/** Weeks of same-weekday history, and how many of them must have data. */
const BASELINE_WEEKS = 4;
const MIN_BASELINE_DAYS = 3;
/** Skip quiet sites: a baseline under this many visitors swings too much to mean anything. */
export const MIN_BASELINE_VISITORS = 20;
const MAX_CALLOUTS = 5;
const MAX_DAYS_SCANNED = 62;
const DRIVERS_PER_CALLOUT = 3;

export interface Driver {
  referrer: string;
  /** Visitors that day minus the same referrer's baseline. */
  change: number;
}

export interface Callout {
  day: string;
  visitors: number;
  baseline: number;
  /** (visitors - baseline) / baseline. */
  change: number;
  direction: 'up' | 'down';
  drivers: Driver[];
}

/** Pure check on one day. Returns null when there is not enough history or the day is normal. */
export function judgeDay(day: string, visitorsByDay: Map<string, number>): { visitors: number; baseline: number; change: number } | null {
  const history: number[] = [];
  for (let week = 1; week <= BASELINE_WEEKS; week += 1) {
    const value = visitorsByDay.get(shiftDate(day, -7 * week));
    if (value != null) history.push(value);
  }
  if (history.length < MIN_BASELINE_DAYS) return null;
  const baseline = history.reduce((sum, value) => sum + value, 0) / history.length;
  if (baseline < MIN_BASELINE_VISITORS) return null;
  const visitors = visitorsByDay.get(day);
  if (visitors == null) return null;
  const change = (visitors - baseline) / baseline;
  if (Math.abs(change) < ANOMALY_THRESHOLD) return null;
  return { visitors, baseline: Math.round(baseline * 10) / 10, change: Math.round(change * 1000) / 1000 };
}

export async function anomalies(env: Env, site: Site, range: Range): Promise<{ callouts: Callout[] }> {
  const from = range.from < shiftDate(range.to, -(MAX_DAYS_SCANNED - 1)) ? shiftDate(range.to, -(MAX_DAYS_SCANNED - 1)) : range.from;
  const totals = await env.CORE.prepare(`
    SELECT day, SUM(visitors) AS v FROM stats_daily
    WHERE sid = ? AND dim = 'total' AND day >= ? AND day <= ?
    GROUP BY day
  `).bind(site.sid, shiftDate(from, -7 * BASELINE_WEEKS), range.to).all<{ day: string; v: number }>();
  const byDay = new Map(totals.results.map((row) => [row.day, Number(row.v) || 0]));

  const found: Array<Omit<Callout, 'drivers'>> = [];
  for (let day = from; day <= range.to; day = shiftDate(day, 1)) {
    const verdict = judgeDay(day, byDay);
    if (verdict) found.push({ day, ...verdict, direction: verdict.change > 0 ? 'up' : 'down' });
  }
  // Newest first, so a long range shows what just happened.
  const chosen = found.sort((a, b) => b.day.localeCompare(a.day)).slice(0, MAX_CALLOUTS);
  if (!chosen.length) return { callouts: [] };

  // One query for every day involved: the anomalous days and their baseline days.
  const needed = new Set<string>();
  for (const callout of chosen) {
    needed.add(callout.day);
    for (let week = 1; week <= BASELINE_WEEKS; week += 1) needed.add(shiftDate(callout.day, -7 * week));
  }
  const days = [...needed];
  const rows = await env.CORE.prepare(`
    SELECT day, k, visitors FROM stats_daily
    WHERE sid = ? AND dim = 'ref_host' AND k != '' AND day IN (${days.map(() => '?').join(',')})
    ORDER BY visitors DESC
    LIMIT 4000
  `).bind(site.sid, ...days).all<{ day: string; k: string; visitors: number }>();
  const perDay = new Map<string, Map<string, number>>();
  for (const row of rows.results) {
    const bucket = perDay.get(row.day) || new Map<string, number>();
    bucket.set(row.k, Number(row.visitors) || 0);
    perDay.set(row.day, bucket);
  }

  const callouts: Callout[] = chosen.map((callout) => {
    const history = [1, 2, 3, 4].map((week) => shiftDate(callout.day, -7 * week)).filter((day) => byDay.has(day));
    const today = perDay.get(callout.day) || new Map<string, number>();
    const keys = new Set(today.keys());
    for (const day of history) for (const k of perDay.get(day)?.keys() || []) keys.add(k);
    const drivers: Driver[] = [];
    for (const k of keys) {
      const avg = history.length ? history.reduce((sum, day) => sum + (perDay.get(day)?.get(k) || 0), 0) / history.length : 0;
      const change = Math.round(((today.get(k) || 0) - avg) * 10) / 10;
      // Only referrers that moved the same way as the day.
      if (callout.direction === 'up' ? change > 0 : change < 0) drivers.push({ referrer: k, change });
    }
    drivers.sort((a, b) => Math.abs(b.change) - Math.abs(a.change) || a.referrer.localeCompare(b.referrer));
    return { ...callout, drivers: drivers.slice(0, DRIVERS_PER_CALLOUT) };
  });
  return { callouts };
}
