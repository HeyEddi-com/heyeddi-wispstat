/**
 * Top movers and landing-page quality, both read from daily rollups.
 */

import type { Env, Site } from '../lib/types';
import { previousRange } from '../lib/dates';
import type { Range } from './queries';

const MOVERS_PER_SIDE = 3;
/** Rows read per period and dimension. Keeps memory bounded on high-cardinality sites. */
const MAX_ROWS_PER_PERIOD = 2000;
const MIN_SESSIONS_TO_FLAG = 20;
const FLAG_BOUNCE_RATE = 0.7;

interface Mover {
  k: string;
  current: number;
  previous: number;
  change: number;
  /** Relative change, or null when the value did not exist before. */
  pct: number | null;
}

export interface MoverGroup {
  dim: 'path' | 'ref_host' | 'country' | 'channel';
  metric: 'pv' | 'visitors';
  gains: Mover[];
  losses: Mover[];
}

async function statsByKey(env: Env, sid: number, dim: string, column: 'pv' | 'visitors', range: Range): Promise<Map<string, number>> {
  const rows = await env.CORE.prepare(`
    SELECT k, SUM(${column}) AS v FROM stats_daily
    WHERE sid = ? AND dim = ? AND day >= ? AND day <= ? AND k != ''
    GROUP BY k
    ORDER BY v DESC
    LIMIT ${MAX_ROWS_PER_PERIOD}
  `).bind(sid, dim, range.from, range.to).all<{ k: string; v: number }>();
  return new Map(rows.results.map((row) => [row.k, Number(row.v) || 0]));
}

async function channelVisitors(env: Env, sid: number, range: Range): Promise<Map<string, number>> {
  const rows = await env.CORE.prepare(`
    SELECT channel AS k, SUM(visitors) AS v FROM sources_daily
    WHERE sid = ? AND day >= ? AND day <= ? GROUP BY channel
    ORDER BY v DESC
    LIMIT ${MAX_ROWS_PER_PERIOD}
  `).bind(sid, range.from, range.to).all<{ k: string; v: number }>();
  return new Map(rows.results.map((row) => [row.k, Number(row.v) || 0]));
}

function rank(current: Map<string, number>, previous: Map<string, number>): Pick<MoverGroup, 'gains' | 'losses'> {
  const keys = new Set([...current.keys(), ...previous.keys()]);
  const all: Mover[] = [];
  for (const k of keys) {
    const now = current.get(k) || 0;
    const before = previous.get(k) || 0;
    const change = now - before;
    if (change === 0) continue;
    all.push({ k, current: now, previous: before, change, pct: before === 0 ? null : change / before });
  }
  const byBiggest = (a: Mover, b: Mover) => Math.abs(b.change) - Math.abs(a.change) || a.k.localeCompare(b.k);
  return {
    gains: all.filter((m) => m.change > 0).sort(byBiggest).slice(0, MOVERS_PER_SIDE),
    losses: all.filter((m) => m.change < 0).sort(byBiggest).slice(0, MOVERS_PER_SIDE),
  };
}

export async function movers(env: Env, site: Site, range: Range): Promise<MoverGroup[]> {
  const prev = previousRange(range.from, range.to);
  const specs = [
    { dim: 'path' as const, metric: 'pv' as const },
    { dim: 'ref_host' as const, metric: 'visitors' as const },
    { dim: 'country' as const, metric: 'visitors' as const },
  ];
  const groups: MoverGroup[] = [];
  for (const spec of specs) {
    const [now, before] = await Promise.all([
      statsByKey(env, site.sid, spec.dim, spec.metric, range),
      statsByKey(env, site.sid, spec.dim, spec.metric, prev),
    ]);
    groups.push({ ...spec, ...rank(now, before) });
  }
  const [now, before] = await Promise.all([channelVisitors(env, site.sid, range), channelVisitors(env, site.sid, prev)]);
  groups.push({ dim: 'channel', metric: 'visitors', ...rank(now, before) });
  return groups;
}

interface LandingPage {
  path: string;
  sessions: number;
  bounce_rate: number;
  avg_duration_s: number | null;
  pages_per_session: number;
  /** Busy and mostly bouncing: worth a look. */
  attention: boolean;
}

export async function landing(env: Env, site: Site, range: Range) {
  if (!site.sessions_enabled) return { enabled: false, pages: [] as LandingPage[], channels: [] as unknown[] };

  const rows = await env.CORE.prepare(`
    SELECT k AS path, SUM(sessions) AS sessions, SUM(pv) AS pv, SUM(bounces) AS bounces,
           SUM(dur_s_sum) AS dur_s_sum, SUM(dur_n) AS dur_n
    FROM sessions_daily
    WHERE sid = ? AND dim = 'path-entry' AND day >= ? AND day <= ? AND k != ''
    GROUP BY k
    ORDER BY sessions DESC, k
    LIMIT 25
  `).bind(site.sid, range.from, range.to).all<{ path: string; sessions: number; pv: number; bounces: number; dur_s_sum: number; dur_n: number }>();

  // "Busy" means in the top half of the listed pages and at least MIN_SESSIONS_TO_FLAG sessions.
  const sessionCounts = rows.results.map((row) => Number(row.sessions) || 0).sort((a, b) => a - b);
  const median = sessionCounts.length ? sessionCounts[Math.floor(sessionCounts.length / 2)]! : 0;
  const pages: LandingPage[] = rows.results.map((row) => {
    const sessions = Number(row.sessions) || 0;
    const bounceRate = sessions ? (Number(row.bounces) || 0) / sessions : 0;
    return {
      path: row.path,
      sessions,
      bounce_rate: Math.round(bounceRate * 1000) / 1000,
      avg_duration_s: Number(row.dur_n) ? Math.round((Number(row.dur_s_sum) || 0) / Number(row.dur_n)) : null,
      pages_per_session: sessions ? Math.round(((Number(row.pv) || 0) / sessions) * 10) / 10 : 0,
      attention: sessions >= MIN_SESSIONS_TO_FLAG && sessions >= median && bounceRate >= FLAG_BOUNCE_RATE,
    };
  });

  const visitors = await channelVisitors(env, site.sid, range);
  const goals = await env.CORE.prepare(`
    SELECT channel, SUM(converters) AS converters, SUM(conversions) AS conversions
    FROM goals_daily WHERE sid = ? AND day >= ? AND day <= ? GROUP BY channel
  `).bind(site.sid, range.from, range.to).all<{ channel: string; converters: number; conversions: number }>();
  const converted = new Map(goals.results.map((row) => [row.channel, row]));
  const channels = [...visitors.entries()]
    .map(([channel, count]) => {
      const goal = converted.get(channel);
      const converters = Number(goal?.converters) || 0;
      return {
        channel,
        visitors: count,
        converters,
        conversions: Number(goal?.conversions) || 0,
        conversion_rate: count ? Math.round((converters / count) * 10000) / 10000 : 0,
      };
    })
    .sort((a, b) => b.visitors - a.visitors);

  return { enabled: true, pages, channels };
}
