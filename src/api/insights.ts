/**
 * Funnels, consented retention, and FX conversion.
 */

import type { Env, Site } from '../lib/types';
import { funnelCounts } from '../lib/funnel';
import { convertMinor } from '../lib/money';
import { funnelHitsForDay } from '../cron/funnels';
import { dayFromSuffix, listEventPartitions, suffixFromDay } from '../lib/partitions';

export async function listFunnels(env: Env, site: Site): Promise<Array<{ funnel_id: number; name: string; steps: string[] }>> {
  const rows = await env.CORE.prepare(
    'SELECT funnel_id, name, steps_json FROM funnels WHERE sid = ? ORDER BY funnel_id'
  ).bind(site.sid).all<{ funnel_id: number; name: string; steps_json: string }>();
  return rows.results.map((row) => ({
    funnel_id: row.funnel_id,
    name: row.name,
    steps: JSON.parse(row.steps_json) as string[],
  }));
}

export async function saveFunnel(env: Env, site: Site, name: string, steps: string[]): Promise<number> {
  const now = Math.floor(Date.now() / 1000);
  const result = await env.CORE.prepare(
    'INSERT INTO funnels (sid, name, steps_json, created_at) VALUES (?, ?, ?, ?)'
  ).bind(site.sid, name, JSON.stringify(steps), now).run();
  return Number(result.meta.last_row_id || 0);
}

export async function deleteFunnel(env: Env, site: Site, funnelId: number): Promise<void> {
  await env.CORE.batch([
    env.CORE.prepare('DELETE FROM funnels WHERE sid = ? AND funnel_id = ?').bind(site.sid, funnelId),
    env.CORE.prepare('DELETE FROM funnel_daily WHERE sid = ? AND funnel_id = ?').bind(site.sid, funnelId),
  ]);
}

export interface FunnelResult {
  steps: string[];
  /** Visitor-days that reached each step, summed over the range. */
  counts: number[];
  /** First day the counts cover, or null when there is no data at all. */
  covered_from: string | null;
  /** True when the range starts before covered_from, so the counts are for part of it. */
  partial: boolean;
  /** True when a busy day was cut off at the row limit. */
  truncated: boolean;
}

/**
 * Counts for every funnel over a range. Days that still have a raw partition are counted live.
 * Older days come from funnel_daily, which exists only for days that closed after the funnel was made.
 * Visitor hashes change every day, so a person who returns on another day counts again.
 */
export async function funnelReports(
  env: Env,
  site: Site,
  funnels: Array<{ funnel_id: number; steps: string[] }>,
  from: string,
  to: string
): Promise<Map<number, FunnelResult>> {
  const out = new Map<number, FunnelResult>();
  if (!funnels.length) return out;
  const start = suffixFromDay(from);
  const end = suffixFromDay(to);
  const live = (await listEventPartitions(env.INGEST)).filter((suffix) => suffix >= start && suffix <= end).sort();
  const liveDays = new Set(live.map((suffix) => dayFromSuffix(suffix)));

  const totals = new Map(funnels.map((funnel) => [funnel.funnel_id, funnel.steps.map(() => 0)]));
  const first = new Map<number, string | null>(funnels.map((funnel) => [funnel.funnel_id, null]));
  const note = (id: number, day: string) => {
    const current = first.get(id);
    if (!current || day < current) first.set(id, day);
  };
  let truncated = false;

  for (const suffix of live) {
    const day = dayFromSuffix(suffix);
    const { hits, truncated: cut } = await funnelHitsForDay(env, site.sid, day);
    truncated = truncated || cut;
    for (const funnel of funnels) {
      const counts = funnelCounts(funnel.steps, hits);
      const sum = totals.get(funnel.funnel_id)!;
      counts.forEach((value, index) => { sum[index] = (sum[index] || 0) + value; });
      note(funnel.funnel_id, day);
    }
  }

  const rolled = await env.CORE.prepare(`
    SELECT funnel_id, day, step, visitors FROM funnel_daily
    WHERE sid = ? AND day >= ? AND day <= ?
  `).bind(site.sid, from, to).all<{ funnel_id: number; day: string; step: number; visitors: number }>();
  for (const row of rolled.results) {
    if (liveDays.has(row.day)) continue;
    const sum = totals.get(row.funnel_id);
    if (!sum || row.step >= sum.length) continue;
    sum[row.step] = (sum[row.step] || 0) + (Number(row.visitors) || 0);
    note(row.funnel_id, row.day);
  }

  for (const funnel of funnels) {
    const coveredFrom = first.get(funnel.funnel_id) ?? null;
    out.set(funnel.funnel_id, {
      steps: funnel.steps,
      counts: totals.get(funnel.funnel_id)!,
      covered_from: coveredFrom,
      partial: coveredFrom == null || coveredFrom > from,
      truncated,
    });
  }
  return out;
}

export async function retentionReport(env: Env, site: Site): Promise<{
  mode: 'consented';
  visitors: number;
  returning: number;
  cohorts: Array<{ first_day: string; visitors: number; returning: number }>;
}> {
  const totals = await env.CORE.prepare(`
    SELECT COUNT(*) AS visitors,
           SUM(CASE WHEN active_days > 1 THEN 1 ELSE 0 END) AS returning
    FROM consented_visitors WHERE sid = ?
  `).bind(site.sid).first<{ visitors: number; returning: number }>();
  const cohorts = await env.CORE.prepare(`
    SELECT first_day,
           COUNT(*) AS visitors,
           SUM(CASE WHEN active_days > 1 THEN 1 ELSE 0 END) AS returning
    FROM consented_visitors
    WHERE sid = ?
    GROUP BY first_day
    ORDER BY first_day DESC
    LIMIT 90
  `).bind(site.sid).all<{ first_day: string; visitors: number; returning: number }>();
  return {
    mode: 'consented',
    visitors: totals?.visitors || 0,
    returning: totals?.returning || 0,
    cohorts: cohorts.results,
  };
}

export async function fxTable(env: Env): Promise<Record<string, number>> {
  const rows = await env.CORE.prepare('SELECT code, usd_per_unit FROM fx_rates').all<{ code: string; usd_per_unit: number }>();
  const table: Record<string, number> = { USD: 1 };
  for (const row of rows.results) table[row.code] = row.usd_per_unit;
  return table;
}

export function convertSiteAmount(amount: number, site: Site, table: Record<string, number>): { amount: number; currency: string } {
  const currency = (site.reporting_currency || site.currency || 'USD').toUpperCase();
  return {
    amount: convertMinor(amount, site.currency || 'USD', currency, table),
    currency,
  };
}
