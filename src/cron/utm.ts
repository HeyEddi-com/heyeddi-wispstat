/**
 * UTM argument and event property rollups from one raw day partition.
 */

import type { Env } from '../lib/types';
import { partitionTables, suffixFromDay } from '../lib/partitions';
import type { UtmArgRow } from '../lib/utm';

export interface PropRow {
  event: string;
  key: string;
  value: string;
  visitors: number;
  value_x100: number;
}

export async function partitionHasTable(env: Env, table: string): Promise<boolean> {
  const row = await env.INGEST.prepare("SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = ?").bind(table).first();
  return !!row;
}

/** One row per distinct combination of the five UTM arguments. Untagged visitors are skipped. */
export async function utmArgRowsForDay(env: Env, sid: number, day: string): Promise<UtmArgRow[]> {
  const { ev, vis } = partitionTables(suffixFromDay(day));
  const rows = await env.INGEST.prepare(`
    SELECT COALESCE(v.source, '') AS source, COALESCE(v.medium, '') AS medium, COALESCE(v.campaign, '') AS campaign,
           COALESCE(v.content, '') AS content, COALESCE(v.term, '') AS term,
           COUNT(*) AS visitors, COALESCE(SUM(p.pv), 0) AS pv
    FROM ${vis} v
    LEFT JOIN (SELECT vh, COUNT(*) AS pv FROM ${ev} WHERE sid = ? AND k = 0 GROUP BY vh) p ON p.vh = v.vh
    WHERE v.sid = ?
      AND (COALESCE(v.source, '') != '' OR COALESCE(v.medium, '') != '' OR COALESCE(v.campaign, '') != ''
           OR COALESCE(v.content, '') != '' OR COALESCE(v.term, '') != '')
    GROUP BY 1, 2, 3, 4, 5
  `).bind(sid, sid).all<UtmArgRow>();
  return rows.results.map((row) => ({ ...row, visitors: Number(row.visitors) || 0, pv: Number(row.pv) || 0 }));
}

/** Property values per event, using the slot to key mapping saved in prop_defs. */
export async function propRowsForDay(env: Env, sid: number, day: string): Promise<PropRow[]> {
  const { ev } = partitionTables(suffixFromDay(day));
  const defs = await env.CORE.prepare('SELECT slot, key FROM prop_defs WHERE sid = ?').bind(sid).all<{ slot: number; key: string }>();
  const out: PropRow[] = [];
  for (const def of defs.results) {
    if (![1, 2, 3].includes(def.slot)) continue;
    const column = `p${def.slot}`;
    const rows = await env.INGEST.prepare(`
      SELECT name AS event, ${column} AS value, COUNT(DISTINCT vh) AS visitors, COALESCE(SUM(value_x100), 0) AS value_x100
      FROM ${ev}
      WHERE sid = ? AND k = 1 AND name IS NOT NULL AND ${column} IS NOT NULL AND ${column} != ''
      GROUP BY name, ${column}
    `).bind(sid).all<{ event: string; value: string; visitors: number; value_x100: number }>();
    for (const row of rows.results) {
      out.push({
        event: row.event,
        key: def.key,
        value: row.value,
        visitors: Number(row.visitors) || 0,
        value_x100: Number(row.value_x100) || 0,
      });
    }
  }
  return out;
}
