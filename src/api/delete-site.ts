/**
 * Deletes a site and everything stored for it: config, keys, rollups and raw events.
 */

import type { Env } from '../lib/types';
import { listEventPartitions, partitionTables } from '../lib/partitions';

/** Tables in CORE that carry a `sid` column. */
const SID_TABLES = [
  'site_members', 'api_keys', 'goals', 'utm_links', 'funnels', 'prop_defs', 'props_daily', 'consented_visitors',
  'stats_hourly', 'stats_daily', 'sources_daily', 'goals_daily', 'sessions_daily', 'utm_args_daily',
  'heat_daily', 'scroll_daily', 'funnel_daily', 'segment_daily',
];

export async function deleteSite(env: Env, sid: number): Promise<void> {
  // Raw events first. If this fails nothing else is gone and the owner can try again.
  for (const suffix of await listEventPartitions(env.INGEST)) {
    const { ev, vis } = partitionTables(suffix);
    await env.INGEST.batch([
      env.INGEST.prepare(`DELETE FROM ${ev} WHERE sid = ?`).bind(sid),
      env.INGEST.prepare(`DELETE FROM ${vis} WHERE sid = ?`).bind(sid),
    ]);
  }
  await env.CORE.batch([
    ...SID_TABLES.map((table) => env.CORE.prepare(`DELETE FROM ${table} WHERE sid = ?`).bind(sid)),
    env.CORE.prepare("DELETE FROM rollup_state WHERE scope LIKE ?").bind(`${sid}:%`),
    env.CORE.prepare('DELETE FROM sites WHERE sid = ?').bind(sid),
  ]);
}
