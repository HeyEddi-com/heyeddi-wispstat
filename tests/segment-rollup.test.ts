import { env } from 'cloudflare:test';
import { beforeAll, describe, expect, it } from 'vitest';
import { closeDay } from '../src/cron/rollup';
import { ensurePartition, forgetPartition, partitionTables, suffixFromDay } from '../src/lib/partitions';
import { applySchema } from './schema';
import { call, ensureOwnerSession, ensureSite } from './helpers';

const OLD = '2026-07-10';
const NEWER = '2026-07-11';

describe('WS-21 phase 2: segments over more than the raw window', () => {
  let cookie = '';
  let siteId = '';
  let sid = 0;

  async function seed(day: string, visitors: Array<{ n: number; country: string; channel: string; paths: string[]; pay?: number }>) {
    const suffix = suffixFromDay(day);
    forgetPartition(suffix); // another test file in this isolate may have cached it before the table was dropped
    await ensurePartition(env.INGEST, suffix);
    const { ev, vis } = partitionTables(suffix);
    await env.INGEST.prepare(`DELETE FROM ${ev} WHERE sid = ?`).bind(sid).run();
    await env.INGEST.prepare(`DELETE FROM ${vis} WHERE sid = ?`).bind(sid).run();
    let ts = 1000;
    for (const v of visitors) {
      const vh = new Uint8Array(16);
      vh[0] = v.n & 255; vh[1] = v.n >> 8;
      await env.INGEST.prepare(`INSERT INTO ${vis} (sid, vh, first_ts, channel, entry_path, country, device) VALUES (?, ?, 1, ?, ?, ?, 'desktop')`).bind(sid, vh, v.channel, v.paths[0], v.country).run();
      for (const path of v.paths) await env.INGEST.prepare(`INSERT INTO ${ev} (sid, ts, k, path, vh, nv, src) VALUES (?, ?, 0, ?, ?, 0, 0)`).bind(sid, ts++, path, vh).run();
      if (v.pay) await env.INGEST.prepare(`INSERT INTO ${ev} (sid, ts, k, name, path, vh, goal_id, value_x100, nv, src) VALUES (?, ?, 1, 'pay', '/', ?, 1, ?, 0, 0)`).bind(sid, ts++, vh, v.pay).run();
    }
  }
  const close = async (day: string) => {
    const row = await env.CORE.prepare('SELECT sid, site_id, tz, name, digest_enabled, sessions_enabled FROM sites WHERE sid = ?').bind(sid).first();
    await closeDay(env, row as never, day);
  };
  const get = async (path: string) => {
    const res = await call(`/api/v1/sites/${siteId}/${path}`, { headers: { cookie } });
    return { status: res.status, body: (await res.json()) as any };
  };

  beforeAll(async () => {
    await applySchema();
    cookie = await ensureOwnerSession();
    ({ siteId, sid } = await ensureSite(cookie, { name: 'Roll', domain: 'example.com' }));
    await env.CORE.prepare('DELETE FROM segment_daily WHERE sid = ?').bind(sid).run();
    // OLD: US x3 (one pays 50), DE x1, and 12 other single-visitor countries, so some fall outside the top 10.
    const others = Array.from({ length: 12 }, (_, i) => ({ n: 100 + i, country: `Z${String.fromCharCode(65 + i)}`, channel: 'Direct', paths: ['/'] }));
    await seed(OLD, [
      { n: 1, country: 'US', channel: 'Direct', paths: ['/', '/pricing'], pay: 5000 },
      { n: 2, country: 'US', channel: 'Organic Search', paths: ['/'] },
      { n: 3, country: 'US', channel: 'Direct', paths: ['/pricing'] },
      { n: 4, country: 'DE', channel: 'Direct', paths: ['/'] },
      ...others,
    ]);
    await close(OLD);
    await env.INGEST.prepare(`DROP TABLE IF EXISTS ev_${suffixFromDay(OLD)}`).run();
    await env.INGEST.prepare(`DROP TABLE IF EXISTS vis_${suffixFromDay(OLD)}`).run();
    await seed(NEWER, [{ n: 5, country: 'US', channel: 'Direct', paths: ['/', '/about'] }]);
  });

  const range = `from=${OLD}&to=${NEWER}`;

  it('keeps a bounded number of rows for a day', async () => {
    const row = await env.CORE.prepare('SELECT COUNT(*) AS n FROM segment_daily WHERE sid = ? AND day = ?').bind(sid, OLD).first<{ n: number }>();
    expect(row!.n).toBeGreaterThan(10);
    expect(row!.n).toBeLessThan(1300);
  });

  it('adds a rolled-up day to a day that is still raw', async () => {
    const { body } = await get(`summary?${range}&filter=country:US`);
    // OLD: 3 visitors, 4 pageviews, 1 conversion of 50. NEWER: 1 visitor, 2 pageviews.
    expect(body.data).toMatchObject({ visitors: 4, pv: 6, conversions: 1, revenue: 50 });
    expect(body.filter).toMatchObject({ covered_from: OLD, partial: false, capped: false });
  });

  it('gives a day series that includes the rolled day', async () => {
    const { body } = await get(`timeseries?${range}&metric=visitors&filter=country:US`);
    expect(body.data).toEqual([{ t: OLD, value: 3 }, { t: NEWER, value: 1 }]);
  });

  it('breaks a rolled segment down by another dimension', async () => {
    const pages = await get(`breakdown?${range}&dim=path&filter=country:US`);
    const byPath = Object.fromEntries(pages.body.data.map((r: any) => [r.k, r.pv]));
    expect(byPath).toMatchObject({ '/': 3, '/pricing': 2, '/about': 1 });
    const channels = await get(`sources?${range}&level=channel&filter=country:US`);
    const direct = channels.body.data.find((r: any) => r.channel === 'Direct');
    expect(direct).toMatchObject({ visitors: 3, converters: 1, value: 50 });
  });

  it('filters by a page over the rolled day', async () => {
    const { body } = await get(`summary?from=${OLD}&to=${OLD}&filter=path:/pricing`);
    expect(body.data).toMatchObject({ visitors: 2, pv: 3 });
  });

  it('says so when the value was not among the biggest that day', async () => {
    const { body } = await get(`summary?from=${OLD}&to=${OLD}&filter=country:ZL`);
    expect(body.data.visitors).toBe(0);
    expect(body.filter.capped).toBe(true);
  });

  it('reads only raw days for a dimension that is not rolled up', async () => {
    const { body } = await get(`summary?${range}&filter=browser:chrome`);
    expect(body.filter.covered_from).toBe(NEWER);
    expect(body.filter.partial).toBe(true);
  });

  it('removes the rollup when the site is deleted', async () => {
    const { deleteSite } = await import('../src/api/delete-site');
    const other = await ensureSite(cookie, { name: 'Gone', domain: 'gone.example.com' });
    await env.CORE.prepare("INSERT INTO segment_daily (sid, day, fdim, fval, bdim, bval, visitors) VALUES (?, ?, 'country', 'US', '', '', 1)").bind(other.sid, OLD).run();
    await deleteSite(env, other.sid);
    expect(await env.CORE.prepare('SELECT 1 AS x FROM segment_daily WHERE sid = ?').bind(other.sid).first()).toBeNull();
  });
});
