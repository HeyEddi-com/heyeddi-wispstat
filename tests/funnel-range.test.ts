import { env } from 'cloudflare:test';
import { beforeAll, describe, expect, it } from 'vitest';
import { closeDay } from '../src/cron/rollup';
import { ensurePartition, suffixFromDay } from '../src/lib/partitions';
import { applySchema } from './schema';
import { call, ensureOwnerSession, ensureSite } from './helpers';

const OLD = '2026-08-03';
const NEWER = '2026-08-04';
const H = { 'content-type': 'application/json', 'x-ws-csrf': '1' };

describe('WS-23 funnels over more than the raw window', () => {
  let cookie = '';
  let siteId = '';
  let sid = 0;
  let funnelId = 0;

  async function seed(day: string, visitors: Array<{ vh: number; names: string[] }>) {
    const suffix = suffixFromDay(day);
    await ensurePartition(env.INGEST, suffix);
    await env.INGEST.prepare(`DELETE FROM ev_${suffix} WHERE sid = ?`).bind(sid).run();
    let ts = 100;
    for (const visitor of visitors) {
      const vh = new Uint8Array(16);
      vh[0] = visitor.vh;
      for (const name of visitor.names) {
        await env.INGEST.prepare(`INSERT INTO ev_${suffix} (sid, ts, k, name, path, vh, nv, src) VALUES (?, ?, 1, ?, '/', ?, 0, 0)`).bind(sid, ts++, name, vh).run();
      }
    }
  }

  const report = async (qs: string) => {
    const res = await call(`/api/v1/sites/${siteId}/funnels?${qs}`, { headers: { cookie } });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: Array<{ funnel_id: number; counts: number[]; covered_from: string | null; partial: boolean }> };
    return body.data.find((funnel) => funnel.funnel_id === funnelId)!;
  };

  beforeAll(async () => {
    await applySchema();
    cookie = await ensureOwnerSession();
    const site = await ensureSite(cookie, { name: 'Funnels', domain: 'example.com' });
    siteId = site.siteId;
    sid = site.sid;
    await env.CORE.prepare('DELETE FROM funnels WHERE sid = ?').bind(sid).run();
    await env.CORE.prepare(`DELETE FROM funnel_daily WHERE sid = ?`).bind(sid).run();
    const made = await call(`/api/v1/sites/${siteId}/funnels`, { method: 'POST', headers: { cookie, ...H }, body: JSON.stringify({ name: 'Buy', steps: ['signup', 'pay'] }) });
    funnelId = ((await made.json()) as { funnel_id: number }).funnel_id;

    await seed(OLD, [{ vh: 1, names: ['signup', 'pay'] }, { vh: 2, names: ['signup'] }, { vh: 3, names: ['pay', 'signup'] }]);
    const row = await env.CORE.prepare('SELECT sid, site_id, tz, name, digest_enabled, sessions_enabled FROM sites WHERE sid = ?').bind(sid).first();
    await closeDay(env, row as never, OLD);
    await env.INGEST.prepare(`DROP TABLE IF EXISTS ev_${suffixFromDay(OLD)}`).run();
    await seed(NEWER, [{ vh: 4, names: ['signup', 'pay'] }, { vh: 5, names: ['signup', 'pay'] }]);
  });

  it('adds a rolled-up day to a day that is still raw', async () => {
    const result = await report(`from=${OLD}&to=${NEWER}`);
    // OLD: 3 reached signup, 1 reached pay. NEWER: 2 and 2.
    expect(result.counts).toEqual([5, 3]);
    expect(result.covered_from).toBe(OLD);
    expect(result.partial).toBe(false);
  });

  it('says so when the range starts before any data', async () => {
    const result = await report(`from=2026-07-25&to=${NEWER}`);
    expect(result.counts).toEqual([5, 3]);
    expect(result.partial).toBe(true);
    expect(result.covered_from).toBe(OLD);
  });

  it('does not count a day twice when it is both raw and rolled up', async () => {
    const row = await env.CORE.prepare('SELECT sid, site_id, tz, name, digest_enabled, sessions_enabled FROM sites WHERE sid = ?').bind(sid).first();
    await closeDay(env, row as never, NEWER); // NEWER is now in funnel_daily and still has its partition
    expect((await report(`from=${NEWER}&to=${NEWER}`)).counts).toEqual([2, 2]);
  });

  it('refuses a funnel whose steps are not strings', async () => {
    const res = await call(`/api/v1/sites/${siteId}/funnels`, { method: 'POST', headers: { cookie, ...H }, body: JSON.stringify({ name: 'Bad', steps: [1, 2] }) });
    expect(res.status).toBe(400);
  });

  it('answers a JSON null body with 400, not 500', async () => {
    const res = await call(`/api/v1/sites/${siteId}/funnels`, { method: 'POST', headers: { cookie, ...H }, body: 'null' });
    expect(res.status).toBe(400);
    const members = await call(`/api/v1/sites/${siteId}/members`, { method: 'PUT', headers: { cookie, ...H }, body: 'null' });
    expect(members.status).toBe(400);
  });

  it('drops the rollup rows with the funnel', async () => {
    await call(`/api/v1/sites/${siteId}/funnels/${funnelId}`, { method: 'DELETE', headers: { cookie, 'x-ws-csrf': '1' } });
    expect(await env.CORE.prepare('SELECT 1 AS x FROM funnel_daily WHERE sid = ? AND funnel_id = ?').bind(sid, funnelId).first()).toBeNull();
  });
});
