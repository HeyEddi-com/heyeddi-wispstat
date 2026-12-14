import { env } from 'cloudflare:test';
import { beforeAll, describe, expect, it } from 'vitest';
import { closeDay } from '../src/cron/rollup';
import { isAutoEvent } from '../src/lib/auto-events';
import { ensurePartition, suffixFromDay } from '../src/lib/partitions';
import { HEAT_PATHS_PER_DAY } from '../src/api/heatmap';
import { applySchema } from './schema';
import { call, ensureOwnerSession, ensureSite } from './helpers';

const D1 = '2026-07-10';
const D2 = '2026-07-11';

describe('WS-11, 12, 14 heatmap by device, over a range, with a denominator', () => {
  let cookie = '';
  let siteId = '';
  let sid = 0;

  type Heat = {
    from: string; to: string; path: string; device: string; max_clicks: number; legacy_clicks: number; truncated: boolean;
    cells: Array<{ gx: number; gy: number; clicks: number }>;
    devices: Record<string, number>;
    pageviews: number;
    scroll_depth: Array<{ depth: number; events: number; pct: number }>;
    paths: Array<{ path: string; events: number }>;
  };
  const get = async (qs: string): Promise<Heat> => {
    const res = await call(`/api/v1/sites/${siteId}/heatmap?${qs}`, { headers: { cookie } });
    expect(res.status).toBe(200);
    return (await res.json()) as Heat;
  };

  async function seedDay(day: string, rows: Array<{ n: string; p: string; count: number }>, pageviews: Record<string, number>) {
    const suffix = suffixFromDay(day);
    await ensurePartition(env.INGEST, suffix);
    await env.INGEST.prepare(`DELETE FROM ev_${suffix} WHERE sid = ?`).bind(sid).run();
    const vh = new Uint8Array(16);
    for (const row of rows) {
      for (let i = 0; i < row.count; i++) {
        await env.INGEST.prepare(`INSERT INTO ev_${suffix} (sid, ts, k, name, path, vh, nv, src) VALUES (?, ?, 2, ?, ?, ?, 0, 0)`).bind(sid, 100 + i, row.n, row.p, vh).run();
      }
    }
    for (const [path, count] of Object.entries(pageviews)) {
      for (let i = 0; i < count; i++) {
        await env.INGEST.prepare(`INSERT INTO ev_${suffix} (sid, ts, k, name, path, vh, nv, src) VALUES (?, ?, 0, NULL, ?, ?, 0, 0)`).bind(sid, 50 + i, path, vh).run();
      }
    }
  }

  beforeAll(async () => {
    await applySchema();
    cookie = await ensureOwnerSession();
    const site = await ensureSite(cookie, { name: 'Heat', domain: 'example.com' });
    siteId = site.siteId;
    sid = site.sid;
    for (const t of ['heat_daily', 'scroll_daily', 'stats_daily']) {
      await env.CORE.prepare(`DELETE FROM ${t} WHERE sid = ? AND day >= '2026-07-01' AND day <= '2026-07-31'`).bind(sid).run();
    }
    // Day 1 gets rolled up and its partition dropped. Day 2 stays raw.
    await seedDay(D1, [
      { n: 'hm.3.4.d', p: '/', count: 5 },
      { n: 'hm.3.4.m', p: '/', count: 2 },
      { n: 'hm.1.1', p: '/', count: 7 }, // legacy, before the device letter
      { n: 'scroll.25', p: '/', count: 8 },
      { n: 'scroll.50', p: '/', count: 4 },
    ], { '/': 10 });
    const site1 = await env.CORE.prepare('SELECT sid, site_id, tz, name, digest_enabled, sessions_enabled FROM sites WHERE sid = ?').bind(sid).first();
    await closeDay(env, site1 as never, D1);
    await env.INGEST.prepare(`DROP TABLE IF EXISTS ev_${suffixFromDay(D1)}`).run();
    await seedDay(D2, [
      { n: 'hm.3.4.d', p: '/', count: 3 },
      { n: 'hm.9.9.t', p: '/', count: 1 },
      { n: 'scroll.25', p: '/', count: 5 },
    ], { '/': 10 });
  });

  it('recognises the device letter as an automatic event', () => {
    expect(isAutoEvent('hm.3.4.m')).toBe(true);
    expect(isAutoEvent('hm.3.4')).toBe(true);
    expect(isAutoEvent('hm.3.4.z')).toBe(false);
  });

  it('sums a date range across a rolled-up day and a raw day', async () => {
    const body = await get(`from=${D1}&to=${D2}&path=/`);
    expect(body.cells.find((c) => c.gx === 3 && c.gy === 4)?.clicks).toBe(10); // 5 + 2 + 3
    expect(body.devices).toEqual({ desktop: 8, mobile: 2, tablet: 1 });
  });

  it('serves a full 31-day range with the same totals, and refuses 32', async () => {
    const body = await get(`from=2026-06-11&to=${D2}&path=/`);
    expect(body.cells.find((c) => c.gx === 3 && c.gy === 4)?.clicks).toBe(10);
    const tooLong = await call(`/api/v1/sites/${siteId}/heatmap?from=2026-06-10&to=${D2}`, { headers: { cookie } });
    expect(tooLong.status).toBe(400);
  });

  it('filters by device', async () => {
    const body = await get(`from=${D1}&to=${D2}&path=/&device=mobile`);
    expect(body.cells).toEqual([{ gx: 3, gy: 4, clicks: 2 }]);
  });

  it('reports clicks from before the change instead of mixing them in', async () => {
    const body = await get(`from=${D1}&to=${D2}&path=/`);
    expect(body.legacy_clicks).toBe(7);
    expect(body.cells.some((c) => c.gx === 1 && c.gy === 1)).toBe(false);
  });

  it('gives scroll depth as a share of pageviews', async () => {
    const body = await get(`from=${D1}&to=${D2}&path=/`);
    expect(body.pageviews).toBe(20);
    expect(body.scroll_depth.find((s) => s.depth === 25)).toMatchObject({ events: 13, pct: 0.65 });
    expect(body.scroll_depth.find((s) => s.depth === 50)).toMatchObject({ events: 4, pct: 0.2 });
  });

  it('does not truncate busy days: every path is listed', async () => {
    await seedDay(D2, Array.from({ length: 60 }, (_, i) => ({ n: 'hm.0.0.d', p: `/p${i}`, count: 1 })), {});
    const body = await get(`from=${D2}&to=${D2}`);
    expect(body.paths.length).toBeGreaterThanOrEqual(40);
    expect(body.truncated).toBe(false);
  });

  it('keeps only the top paths per day in the rollup', async () => {
    const day = '2026-07-12';
    const rows = Array.from({ length: HEAT_PATHS_PER_DAY + 20 }, (_, i) => ({ n: 'hm.0.0.d', p: `/r${i}`, count: i < 5 ? 3 : 1 }));
    await seedDay(day, rows, {});
    const site = await env.CORE.prepare('SELECT sid, site_id, tz, name, digest_enabled, sessions_enabled FROM sites WHERE sid = ?').bind(sid).first();
    await closeDay(env, site as never, day);
    const kept = await env.CORE.prepare('SELECT COUNT(DISTINCT path) AS n FROM heat_daily WHERE sid = ? AND day = ?').bind(sid, day).first<{ n: number }>();
    expect(kept?.n).toBe(HEAT_PATHS_PER_DAY);
    const top = await env.CORE.prepare("SELECT 1 AS ok FROM heat_daily WHERE sid = ? AND day = ? AND path = '/r0'").bind(sid, day).first();
    expect(top).toBeTruthy();
  });
});
