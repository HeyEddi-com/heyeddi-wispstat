/**
 * Segment numbers for days that no longer have raw events, read from segment_daily.
 * Only the biggest values of a few dimensions are rolled up (see src/cron/segments.ts), so a value
 * outside the top that day reads as zero and the caller is told through `capped`.
 */

import type { Env } from '../lib/types';
import { CAP_BDIM, ROLLED_BREAKDOWN_DIMS, ROLLED_FILTER_DIMS, VALUES_PER_DIM } from '../cron/segments';
import type { Range } from './queries';
import type { Segment } from './segment';

export interface RolledTotals {
  pv: number; events: number; visitors: number; conversions: number; converters: number; value_x100: number;
}

export interface RolledRow extends RolledTotals { k: string }

export interface RolledCoverage {
  /** Days read from the rollup: closed days in the range that have no raw partition any more. */
  days: string[];
  /** True when a day had more values than were kept and this segment's value was not among them. */
  capped: boolean;
}

const COLUMNS = 'visitors, pv, events, conversions, converters, value_x100';

function totalsOf(row: Record<string, unknown>): RolledTotals {
  return {
    visitors: Number(row.visitors) || 0, pv: Number(row.pv) || 0, events: Number(row.events) || 0,
    conversions: Number(row.conversions) || 0, converters: Number(row.converters) || 0, value_x100: Number(row.value_x100) || 0,
  };
}

export function canRoll(seg: Segment): boolean {
  return (ROLLED_FILTER_DIMS as readonly string[]).includes(seg.dim);
}

async function coveredDays(env: Env, sid: number, seg: Segment, range: Range, live: Set<string>) {
  const caps = await env.CORE.prepare(`
    SELECT day, visitors FROM segment_daily
    WHERE sid = ? AND fdim = ? AND fval = '' AND bdim = ? AND day >= ? AND day <= ?
  `).bind(sid, seg.dim, CAP_BDIM, range.from, range.to).all<{ day: string; visitors: number }>();
  const days = caps.results.filter((row) => !live.has(row.day));
  return new Map(days.map((row) => [row.day, Number(row.visitors) || 0]));
}

/** Per-day totals for the segment from the rollup. */
export async function rolledTotals(env: Env, sid: number, seg: Segment, range: Range, live: Set<string>) {
  const empty = { byDay: new Map<string, RolledTotals>(), coverage: { days: [], capped: false } as RolledCoverage };
  if (!canRoll(seg)) return empty;
  const covered = await coveredDays(env, sid, seg, range, live);
  if (!covered.size) return empty;
  const rows = await env.CORE.prepare(`
    SELECT day, ${COLUMNS} FROM segment_daily
    WHERE sid = ? AND fdim = ? AND fval = ? AND bdim = '' AND day >= ? AND day <= ?
  `).bind(sid, seg.dim, seg.value, range.from, range.to).all<Record<string, unknown> & { day: string }>();
  const byDay = new Map<string, RolledTotals>();
  for (const row of rows.results) if (covered.has(row.day)) byDay.set(row.day, totalsOf(row));
  const capped = [...covered].some(([day, distinct]) => !byDay.has(day) && distinct > VALUES_PER_DIM);
  return { byDay, coverage: { days: [...covered.keys()].sort(), capped } };
}

/** Breakdown rows from the rollup for one dimension, summed over the covered days. Null when not rolled up. */
export async function rolledBreakdown(env: Env, sid: number, seg: Segment, range: Range, live: Set<string>, bdim: string) {
  if (!canRoll(seg) || !(ROLLED_BREAKDOWN_DIMS as readonly string[]).includes(bdim)) return null;
  if (bdim === seg.dim && seg.dim === 'path') return null;
  const { byDay, coverage } = await rolledTotals(env, sid, seg, range, live);
  if (!coverage.days.length) return { rows: [] as RolledRow[], coverage };
  const sums = new Map<string, RolledRow>();
  const add = (k: string, t: RolledTotals) => {
    const current = sums.get(k) || { k, pv: 0, events: 0, visitors: 0, conversions: 0, converters: 0, value_x100: 0 };
    for (const key of ['pv', 'events', 'visitors', 'conversions', 'converters', 'value_x100'] as const) current[key] += t[key];
    sums.set(k, current);
  };
  if (bdim === seg.dim) {
    // Inside one value, that value is the whole breakdown.
    for (const totals of byDay.values()) add(seg.value, totals);
  } else {
    const rows = await env.CORE.prepare(`
      SELECT day, bval, ${COLUMNS} FROM segment_daily
      WHERE sid = ? AND fdim = ? AND fval = ? AND bdim = ? AND day >= ? AND day <= ?
    `).bind(sid, seg.dim, seg.value, bdim, range.from, range.to).all<Record<string, unknown> & { day: string; bval: string }>();
    const covered = new Set(coverage.days);
    for (const row of rows.results) if (covered.has(row.day)) add(row.bval, totalsOf(row));
  }
  return { rows: [...sums.values()], coverage };
}
