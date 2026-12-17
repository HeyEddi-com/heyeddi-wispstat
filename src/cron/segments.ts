/**
 * Segment rollups for one raw day partition, written to segment_daily at day close.
 *
 * Only the biggest values are kept so the rows written per day stay bounded:
 * at most VALUES_PER_DIM values of each filter dimension, and at most ROWS_PER_PAIR rows of each
 * breakdown inside one value. With 4 filter dimensions and 4 breakdown dimensions that is under
 * 1,300 rows per site per day, however much traffic the site has.
 */

import type { Env } from '../lib/types';
import { partitionTables, suffixFromDay } from '../lib/partitions';

/** Dimensions a report can be limited to over a long range. */
export const ROLLED_FILTER_DIMS = ['country', 'device', 'channel', 'path'] as const;
/** Dimensions a limited report can be broken down by over a long range. */
export const ROLLED_BREAKDOWN_DIMS = ['path', 'country', 'device', 'channel'] as const;
export const VALUES_PER_DIM = 10;
export const ROWS_PER_PAIR = 10;
export const CAP_BDIM = '#cap';

const VISIT_COLUMN: Record<string, string> = { country: 'country', device: 'device', channel: 'channel' };

export interface SegmentDayRow {
  fdim: string;
  fval: string;
  bdim: string;
  bval: string;
  visitors: number;
  pv: number;
  events: number;
  conversions: number;
  converters: number;
  value_x100: number;
}

type Raw = { f: string; b?: string; visitors: number; pv: number; events: number; conversions: number; converters: number; value_x100: number };

/**
 * What one visitor did that day. A path filter means "visitors who viewed this page", so their whole day
 * is counted, the same as the live read in src/api/segment.ts.
 */
function agg(ev: string): string {
  return `(SELECT vh,
      SUM(CASE WHEN k = 0 THEN 1 ELSE 0 END) AS pv,
      SUM(CASE WHEN k = 1 THEN 1 ELSE 0 END) AS events,
      SUM(CASE WHEN goal_id IS NOT NULL THEN 1 ELSE 0 END) AS conversions,
      COALESCE(SUM(value_x100), 0) AS value_x100
    FROM ${ev} WHERE sid = ? GROUP BY vh)`;
}

const SUMS = `COUNT(*) AS visitors,
  COALESCE(SUM(e.pv), 0) AS pv, COALESCE(SUM(e.events), 0) AS events,
  COALESCE(SUM(e.conversions), 0) AS conversions,
  COALESCE(SUM(CASE WHEN e.conversions > 0 THEN 1 ELSE 0 END), 0) AS converters,
  COALESCE(SUM(e.value_x100), 0) AS value_x100`;

function marks(count: number): string {
  return Array.from({ length: count }, () => '?').join(', ');
}

export async function segmentRowsForDay(env: Env, sid: number, day: string): Promise<SegmentDayRow[]> {
  const { ev, vis } = partitionTables(suffixFromDay(day));
  const out: SegmentDayRow[] = [];
  const all = async (sql: string, binds: Array<string | number>) =>
    (await env.INGEST.prepare(sql).bind(...binds).all<Raw>()).results;
  const push = (fdim: string, bdim: string, row: Raw) => out.push({
    fdim, fval: row.f, bdim, bval: bdim ? String(row.b ?? '') : '',
    visitors: Number(row.visitors) || 0, pv: Number(row.pv) || 0, events: Number(row.events) || 0,
    conversions: Number(row.conversions) || 0, converters: Number(row.converters) || 0, value_x100: Number(row.value_x100) || 0,
  });

  for (const fdim of ROLLED_FILTER_DIMS) {
    // Totals for the biggest values of this dimension, and how many values there were.
    let totals: Raw[];
    let distinct: number;
    if (fdim === 'path') {
      totals = await all(`
        WITH members AS (SELECT path AS f, vh FROM ${ev} WHERE sid = ? AND k = 0 GROUP BY path, vh),
             top AS (SELECT f FROM members GROUP BY f ORDER BY COUNT(*) DESC, f LIMIT ${VALUES_PER_DIM})
        SELECT m.f AS f, ${SUMS}
        FROM members m JOIN ${agg(ev)} e ON e.vh = m.vh
        WHERE m.f IN (SELECT f FROM top)
        GROUP BY m.f ORDER BY visitors DESC, f
      `, [sid, sid]);
      distinct = Number((await env.INGEST.prepare(`SELECT COUNT(DISTINCT path) AS n FROM ${ev} WHERE sid = ? AND k = 0`).bind(sid).first<{ n: number }>())?.n) || 0;
    } else {
      const col = VISIT_COLUMN[fdim]!;
      totals = await all(`
        SELECT v.${col} AS f, ${SUMS}
        FROM ${vis} v LEFT JOIN ${agg(ev)} e ON e.vh = v.vh
        WHERE v.sid = ? AND v.${col} IS NOT NULL AND v.${col} != ''
        GROUP BY v.${col} ORDER BY visitors DESC, f LIMIT ${VALUES_PER_DIM}
      `, [sid, sid]);
      distinct = Number((await env.INGEST.prepare(`SELECT COUNT(DISTINCT ${col}) AS n FROM ${vis} WHERE sid = ? AND ${col} IS NOT NULL AND ${col} != ''`).bind(sid).first<{ n: number }>())?.n) || 0;
    }
    for (const row of totals) push(fdim, '', row);
    out.push({ fdim, fval: '', bdim: CAP_BDIM, bval: '', visitors: distinct, pv: 0, events: 0, conversions: 0, converters: 0, value_x100: 0 });
    if (!totals.length) continue;
    const values = totals.map((row) => row.f);

    for (const bdim of ROLLED_BREAKDOWN_DIMS) {
      if (bdim === fdim) continue;
      let rows: Raw[];
      if (fdim === 'path' && bdim !== 'path') {
        const bcol = VISIT_COLUMN[bdim]!;
        rows = await all(`
          SELECT * FROM (
            SELECT m.f AS f, v.${bcol} AS b, ${SUMS},
                   ROW_NUMBER() OVER (PARTITION BY m.f ORDER BY COUNT(*) DESC, v.${bcol}) AS rn
            FROM (SELECT path AS f, vh FROM ${ev} WHERE sid = ? AND k = 0 AND path IN (${marks(values.length)}) GROUP BY path, vh) m
            JOIN ${agg(ev)} e ON e.vh = m.vh
            JOIN ${vis} v ON v.sid = ? AND v.vh = m.vh
            WHERE v.${bcol} IS NOT NULL AND v.${bcol} != ''
            GROUP BY m.f, v.${bcol}
          ) WHERE rn <= ${ROWS_PER_PAIR}
        `, [sid, ...values, sid, sid]);
      } else if (bdim === 'path') {
        const col = VISIT_COLUMN[fdim]!;
        rows = await all(`
          SELECT * FROM (
            SELECT v.${col} AS f, e.path AS b,
                   COUNT(DISTINCT e.vh) AS visitors,
                   SUM(CASE WHEN e.k = 0 THEN 1 ELSE 0 END) AS pv,
                   SUM(CASE WHEN e.k = 1 THEN 1 ELSE 0 END) AS events,
                   SUM(CASE WHEN e.goal_id IS NOT NULL THEN 1 ELSE 0 END) AS conversions,
                   COUNT(DISTINCT CASE WHEN e.goal_id IS NOT NULL THEN e.vh END) AS converters,
                   COALESCE(SUM(e.value_x100), 0) AS value_x100,
                   ROW_NUMBER() OVER (PARTITION BY v.${col} ORDER BY SUM(CASE WHEN e.k = 0 THEN 1 ELSE 0 END) DESC, e.path) AS rn
            FROM ${ev} e JOIN ${vis} v ON v.sid = e.sid AND v.vh = e.vh
            WHERE e.sid = ? AND v.${col} IN (${marks(values.length)}) AND e.path != ''
            GROUP BY v.${col}, e.path
          ) WHERE rn <= ${ROWS_PER_PAIR}
        `, [sid, ...values]);
      } else {
        const col = VISIT_COLUMN[fdim]!;
        const bcol = VISIT_COLUMN[bdim]!;
        rows = await all(`
          SELECT * FROM (
            SELECT v.${col} AS f, v.${bcol} AS b, ${SUMS},
                   ROW_NUMBER() OVER (PARTITION BY v.${col} ORDER BY COUNT(*) DESC, v.${bcol}) AS rn
            FROM ${vis} v LEFT JOIN ${agg(ev)} e ON e.vh = v.vh
            WHERE v.sid = ? AND v.${col} IN (${marks(values.length)}) AND v.${bcol} IS NOT NULL AND v.${bcol} != ''
            GROUP BY v.${col}, v.${bcol}
          ) WHERE rn <= ${ROWS_PER_PAIR}
        `, [sid, sid, ...values]);
      }
      for (const row of rows) push(fdim, bdim, row);
    }
  }
  return out;
}

/** Rows per INSERT. One statement carries them as JSON, so D1's 100-parameter limit does not apply. */
const ROWS_PER_INSERT = 250;

export function segmentInserts(env: Env, sid: number, day: string, rows: SegmentDayRow[]): D1PreparedStatement[] {
  const statements: D1PreparedStatement[] = [];
  for (let at = 0; at < rows.length; at += ROWS_PER_INSERT) {
    const chunk = rows.slice(at, at + ROWS_PER_INSERT).map((row) => [
      row.fdim, row.fval, row.bdim, row.bval, row.visitors, row.pv, row.events, row.conversions, row.converters, row.value_x100,
    ]);
    statements.push(env.CORE.prepare(`
      INSERT INTO segment_daily (sid, day, fdim, fval, bdim, bval, visitors, pv, events, conversions, converters, value_x100)
      SELECT ?, ?, json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]'), json_extract(value, '$[3]'),
             json_extract(value, '$[4]'), json_extract(value, '$[5]'), json_extract(value, '$[6]'),
             json_extract(value, '$[7]'), json_extract(value, '$[8]'), json_extract(value, '$[9]')
      FROM json_each(?)
    `).bind(sid, day, JSON.stringify(chunk)));
  }
  return statements;
}
