import { env } from 'cloudflare:test';
import { beforeAll, describe, expect, it } from 'vitest';
import { ensurePartition, partitionTables, suffixFromDay } from '../src/lib/partitions';
import { getLocalDate } from '../src/lib/utils';
import { applySchema } from './schema';
import { TEST_UA, call, ensureOwnerSession, ensureSite } from './helpers';

const JSON_HEADERS = { 'content-type': 'application/json', 'x-ws-csrf': '1' };

describe('WS-25 delete a site', () => {
  let cookie = '';
  beforeAll(async () => {
    await applySchema();
    cookie = await ensureOwnerSession();
  });

  it('refuses without the domain, then removes the site, its rollups, keys and raw events', async () => {
    const site = await ensureSite(cookie, { name: 'Doomed', domain: 'doomed.example' });
    const other = await ensureSite(cookie, { name: 'Keeper', domain: 'keeper.example' });
    const day = getLocalDate(Math.floor(Date.now() / 1000), 'UTC');
    const suffix = suffixFromDay(day);
    await ensurePartition(env.INGEST, suffix);
    const { ev } = partitionTables(suffix);
    const vh = new Uint8Array(16);
    for (const sid of [site.sid, other.sid]) {
      await env.INGEST.prepare(`INSERT INTO ${ev} (sid, ts, k, path, vh, nv, src) VALUES (?, 1, 0, '/', ?, 0, 0)`).bind(sid, vh).run();
      await env.CORE.prepare(`INSERT OR REPLACE INTO stats_daily (sid, day, dim, k, pv, visitors, events) VALUES (?, '2026-01-01', 'total', '', 5, 5, 0)`).bind(sid).run();
    }
    await call(`/api/v1/sites/${site.siteId}/goals`, { method: 'POST', headers: { cookie, ...JSON_HEADERS }, body: JSON.stringify({ name: 'g', kind: 'path', match_type: 'exact', pattern: '/x' }) });

    const refused = await call(`/api/v1/sites/${site.siteId}`, { method: 'DELETE', headers: { cookie, ...JSON_HEADERS }, body: JSON.stringify({ confirm: 'wrong.example' }) });
    expect(refused.status).toBe(400);
    expect(await env.CORE.prepare('SELECT 1 AS x FROM sites WHERE sid = ?').bind(site.sid).first()).not.toBeNull();

    const done = await call(`/api/v1/sites/${site.siteId}`, { method: 'DELETE', headers: { cookie, ...JSON_HEADERS }, body: JSON.stringify({ confirm: 'Doomed.Example' }) });
    expect(done.status).toBe(200);
    for (const table of ['sites', 'stats_daily', 'goals']) {
      expect(await env.CORE.prepare(`SELECT 1 AS x FROM ${table} WHERE sid = ?`).bind(site.sid).first(), table).toBeNull();
    }
    expect(await env.INGEST.prepare(`SELECT 1 AS x FROM ${ev} WHERE sid = ?`).bind(site.sid).first()).toBeNull();
    // The other site is untouched.
    expect(await env.CORE.prepare('SELECT 1 AS x FROM sites WHERE sid = ?').bind(other.sid).first()).not.toBeNull();
    expect(await env.INGEST.prepare(`SELECT 1 AS x FROM ${ev} WHERE sid = ?`).bind(other.sid).first()).not.toBeNull();
    expect((await call(`/api/v1/sites/${site.siteId}/summary`, { headers: { cookie } })).status).toBe(404);
  });

  it('needs a sign-in', async () => {
    const res = await call('/api/v1/sites/s_0000000000000000', { method: 'DELETE', headers: JSON_HEADERS, body: '{}' });
    expect([401, 404]).toContain(res.status);
  });
});

describe('WS-35 input checks', () => {
  let cookie = '';
  let siteId = '';
  beforeAll(async () => {
    await applySchema();
    cookie = await ensureOwnerSession();
    siteId = (await ensureSite(cookie, { name: 'Inputs', domain: 'example.com' })).siteId;
  });
  const beacon = (path: '/e' | '/a', body: unknown, origin = 'https://example.com') =>
    call(path, { method: 'POST', headers: { 'content-type': 'text/plain', origin, 'user-agent': TEST_UA, 'cf-connecting-ip': '203.0.113.77' }, body: JSON.stringify(body) });

  it('answers a bad beacon with 400, not 500', async () => {
    expect((await beacon('/e', { s: siteId, k: 'pv', p: 42 })).status).toBe(400);
    expect((await beacon('/e', null)).status).toBe(400);
    expect((await beacon('/a', { s: siteId, p: { x: 1 } })).status).toBe(400);
    expect((await beacon('/e', { s: siteId, k: 'pv', p: '/ok', r: 5, l: ['x'], us: 7 })).status).toBe(204);
  });

  it('accepts /a from a subdomain of the site domain', async () => {
    expect((await beacon('/a', { s: siteId, p: '/' }, 'https://blog.example.com')).status).toBe(200);
    expect((await beacon('/a', { s: siteId, p: '/' }, 'https://evil.test')).status).toBe(204);
  });

  it('validates goal edits and key origins', async () => {
    const headers = { cookie, ...JSON_HEADERS };
    const made = await call(`/api/v1/sites/${siteId}/goals`, { method: 'POST', headers, body: JSON.stringify({ name: 'Buy', kind: 'path', match_type: 'exact', pattern: '/buy' }) });
    const { goal_id } = (await made.json()) as { goal_id: number };
    const patch = (body: unknown) => call(`/api/v1/sites/${siteId}/goals/${goal_id}`, { method: 'PATCH', headers, body: JSON.stringify(body) });
    expect((await patch({ name: 12 })).status).toBe(400);
    expect((await patch({ pattern: '' })).status).toBe(400);
    expect((await patch({ active: 'yes' })).status).toBe(400);
    expect((await patch({ name: 'Buy now', active: false })).status).toBe(200);

    const key = (allowed_origins: unknown) => call(`/api/v1/sites/${siteId}/api-keys`, { method: 'POST', headers, body: JSON.stringify({ kind: 'read', allowed_origins }) });
    expect((await key('https://a.example')).status).toBe(400);
    expect((await key(['javascript:alert(1)'])).status).toBe(400);
    expect((await key(Array.from({ length: 21 }, () => 'https://a.example'))).status).toBe(400);
    expect((await key(['https://a.example/path'])).status).toBe(201);
  });

  it('refuses a visitor hash that is not hex', async () => {
    const day = getLocalDate(Math.floor(Date.now() / 1000), 'UTC');
    await ensurePartition(env.INGEST, suffixFromDay(day));
    const res = await call(`/api/v1/sites/${siteId}/visits/${encodeURIComponent("zz'; DROP TABLE x;--")}?day=${day}`, { headers: { cookie } });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { timeline: unknown[] }).timeline).toEqual([]);
  });
});
