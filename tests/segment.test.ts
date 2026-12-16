import { env } from 'cloudflare:test';
import { beforeAll, describe, expect, it } from 'vitest';
import { ensurePartition, partitionTables, suffixFromDay } from '../src/lib/partitions';
import { applySchema } from './schema';
import { call, ensureOwnerSession, ensureSite } from './helpers';

const DAY = '2026-09-22';
const US = new Uint8Array(16).fill(0x11);
const US2 = new Uint8Array(16).fill(0x12);
const DE = new Uint8Array(16).fill(0x21);

describe('WS-21 segments (raw days)', () => {
  let cookie = '';
  let siteId = '';
  let sid = 0;
  const get = async (path: string) => {
    const res = await call(`/api/v1/sites/${siteId}/${path}`, { headers: { cookie } });
    return { status: res.status, body: (await res.json()) as any };
  };
  const q = (extra: string) => `from=${DAY}&to=${DAY}${extra}`;

  beforeAll(async () => {
    await applySchema();
    cookie = await ensureOwnerSession();
    ({ siteId, sid } = await ensureSite(cookie, { name: 'Segments', domain: 'example.com' }));
    const suffix = suffixFromDay(DAY);
    await ensurePartition(env.INGEST, suffix);
    const { ev, vis } = partitionTables(suffix);
    await env.INGEST.prepare(`DELETE FROM ${ev} WHERE sid = ?`).bind(sid).run();
    await env.INGEST.prepare(`DELETE FROM ${vis} WHERE sid = ?`).bind(sid).run();
    const hit = (vh: Uint8Array, ts: number, k: number, path: string, name: string | null = null, value: number | null = null) =>
      env.INGEST.prepare(`INSERT INTO ${ev} (sid, ts, k, name, path, vh, goal_id, value_x100) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(sid, ts, k, name, path, vh, value == null ? null : 1, value).run();
    await hit(US, 100, 0, '/'); await hit(US, 160, 0, '/pricing'); await hit(US, 200, 1, '/pricing', 'signup', 5000);
    await hit(US2, 300, 0, '/');
    await hit(DE, 400, 0, '/pricing'); await hit(DE, 460, 0, '/about');
    const visit = (vh: Uint8Array, country: string, channel: string) =>
      env.INGEST.prepare(`INSERT INTO ${vis} (sid, vh, first_ts, channel, entry_path, country, device) VALUES (?, ?, 100, ?, '/', ?, 'desktop')`).bind(sid, vh, channel, country).run();
    await visit(US, 'US', 'Direct'); await visit(US2, 'US', 'Organic Search'); await visit(DE, 'DE', 'Direct');
  });

  it('summarises one country and says where the data starts', async () => {
    const { status, body } = await get(`summary?${q('&filter=country:US')}`);
    expect(status).toBe(200);
    expect(body.data).toMatchObject({ visitors: 2, pv: 3, events: 1, conversions: 1, revenue: 50 });
    expect(body.filter).toMatchObject({ dim: 'country', value: 'US', covered_from: DAY, partial: false });
  });

  it('marks a range that starts before the raw days as partial', async () => {
    const { body } = await get(`summary?from=2026-09-01&to=${DAY}&filter=country:DE`);
    expect(body.data.visitors).toBe(1);
    expect(body.filter.partial).toBe(true);
  });

  it('filters by a page the visitor viewed, across all of that visitor\'s pages', async () => {
    const { body } = await get(`breakdown?${q('&dim=path&filter=path:/pricing')}`);
    const rows = Object.fromEntries(body.data.map((row: any) => [row.k, row.pv]));
    expect(rows).toMatchObject({ '/': 1, '/pricing': 2, '/about': 1 });
  });

  it('breaks a segment down by a visit dimension and by source', async () => {
    const a = await get(`breakdown?${q('&dim=country&filter=channel:Direct')}`);
    expect(a.body.data.map((row: any) => [row.k, row.visitors]).sort()).toEqual([['DE', 1], ['US', 1]]);
    const b = await get(`sources?${q('&level=channel&filter=country:US')}`);
    expect(b.body.data.map((row: any) => [row.channel, row.visitors]).sort()).toEqual([['Direct', 1], ['Organic Search', 1]]);
    expect(b.body.data.find((row: any) => row.channel === 'Direct')).toMatchObject({ converters: 1, value: 50 });
  });

  it('returns a day series for the segment', async () => {
    const { body } = await get(`timeseries?${q('&metric=visitors&filter=country:DE')}`);
    expect(body.data).toEqual([{ t: DAY, value: 1 }]);
  });

  it('rejects an unknown or empty filter, and ignores none', async () => {
    expect((await get(`summary?${q('&filter=planet:mars')}`)).status).toBe(400);
    expect((await get(`summary?${q('&filter=country:')}`)).status).toBe(400);
    expect((await get(`summary?${q('')}`)).status).toBe(200);
  });

  it('never matches visitors of another site', async () => {
    const { body } = await get(`summary?${q('&filter=country:FR')}`);
    expect(body.data.visitors).toBe(0);
  });
});
