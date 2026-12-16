/**
 * Funnel step counts for one raw day partition, written to funnel_daily at day close.
 */

import type { Env } from '../lib/types';
import { funnelCounts, type FunnelHit } from '../lib/funnel';
import { partitionTables, suffixFromDay } from '../lib/partitions';

/** Rows read from one day. A busier day is cut off, as the live read is. */
export const FUNNEL_ROW_LIMIT = 20000;

export interface FunnelDayRow {
  funnel_id: number;
  step: number;
  visitors: number;
}

export async function funnelHitsForDay(env: Env, sid: number, day: string): Promise<{ hits: FunnelHit[]; truncated: boolean }> {
  const { ev } = partitionTables(suffixFromDay(day));
  const rows = await env.INGEST.prepare(
    `SELECT hex(vh) AS vh, name, ts FROM ${ev} WHERE sid = ? AND k IN (1, 2) AND name IS NOT NULL ORDER BY ts LIMIT ${FUNNEL_ROW_LIMIT}`
  ).bind(sid).all<{ vh: string; name: string; ts: number }>();
  return { hits: rows.results, truncated: rows.results.length >= FUNNEL_ROW_LIMIT };
}

export async function funnelRowsForDay(env: Env, sid: number, day: string): Promise<FunnelDayRow[]> {
  const funnels = await env.CORE.prepare('SELECT funnel_id, steps_json FROM funnels WHERE sid = ?')
    .bind(sid).all<{ funnel_id: number; steps_json: string }>();
  if (!funnels.results.length) return [];
  const { hits } = await funnelHitsForDay(env, sid, day);
  const out: FunnelDayRow[] = [];
  for (const funnel of funnels.results) {
    const steps = JSON.parse(funnel.steps_json) as string[];
    funnelCounts(steps, hits).forEach((visitors, step) => out.push({ funnel_id: funnel.funnel_id, step, visitors }));
  }
  return out;
}
