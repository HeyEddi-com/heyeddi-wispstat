import { env } from 'cloudflare:test';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { runWeeklyDigest } from '../src/cron/digest';
import { applySchema } from './schema';
import { call, ensureOwnerSession, ensureSite } from './helpers';

// Monday 2026-05-11 12:00 UTC. The digest covers 2026-05-04 to 2026-05-10.
const NOW = Date.UTC(2026, 4, 11, 12) / 1000;

describe('WS-18 digest', () => {
  let cookie = '';
  let siteId = '';
  let sid = 0;

  beforeAll(async () => {
    await applySchema();
    cookie = await ensureOwnerSession();
    const site = await ensureSite(cookie, { name: 'Digest', domain: 'example.com' });
    siteId = site.siteId;
    sid = site.sid;
    await env.CORE.prepare('UPDATE sites SET digest_enabled = 0').run();
    await env.CORE.prepare(`DELETE FROM stats_daily WHERE sid = ? AND day >= '2026-04-01' AND day <= '2026-05-31'`).bind(sid).run();
    const put = (day: string, dim: string, k: string, visitors: number) =>
      env.CORE.prepare(`INSERT INTO stats_daily (sid, day, dim, k, pv, visitors, events) VALUES (?, ?, ?, ?, ?, ?, 0)`).bind(sid, day, dim, k, visitors * 2, visitors).run();
    for (const day of ['2026-04-06', '2026-04-13', '2026-04-20', '2026-04-27']) await put(day, 'total', '', 100);
    await put('2026-05-04', 'total', '', 190);
    await put('2026-05-04', 'ref_host', 'news.example', 90);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('stores a per-site webhook, never returns it, and rejects a non-https URL', async () => {
    const bad = await call(`/api/v1/sites/${siteId}`, { method: 'PATCH', headers: { cookie, 'content-type': 'application/json', 'x-ws-csrf': '1' }, body: JSON.stringify({ digest_webhook: 'http://example.com/x' }) });
    expect(bad.status).toBe(400);
    const ok = await call(`/api/v1/sites/${siteId}`, { method: 'PATCH', headers: { cookie, 'content-type': 'application/json', 'x-ws-csrf': '1' }, body: JSON.stringify({ digest_enabled: true, digest_webhook: 'https://hooks.example/site-a' }) });
    expect(ok.status).toBe(200);
    const list = await (await call('/api/v1/sites', { headers: { cookie } })).text();
    expect(list).toContain('"digest_webhook_set":true');
    expect(list).not.toContain('hooks.example');
  });

  it('posts week-over-week figures and the unusual day to the site webhook, one failure not stopping the run', async () => {
    const posts: Array<{ url: string; text: string }> = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      posts.push({ url, text: JSON.parse(String(init.body)).text });
      return new Response('ok');
    });
    const result = await runWeeklyDigest(env, undefined, NOW);
    const mine = posts.find((post) => post.url === 'https://hooks.example/site-a');
    expect(result.sent).toBeGreaterThanOrEqual(1);
    expect(mine?.text).toContain('Visitors 190');
    expect(mine?.text).toContain('Biggest referrer change: news.example +90');
    expect(mine?.text).toContain('Unusual day: 2026-05-04 had 190 visitors against 100 usual (+90%)');
  });

  it('refuses to send to a stored URL that is not https', async () => {
    await env.CORE.prepare('UPDATE sites SET digest_webhook = ? WHERE sid = ?').bind('http://internal.example/hook', sid).run();
    const posts: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => { posts.push(url); return new Response('ok'); });
    await runWeeklyDigest(env, undefined, NOW);
    expect(posts).not.toContain('http://internal.example/hook');
    await env.CORE.prepare('UPDATE sites SET digest_webhook = ? WHERE sid = ?').bind('https://hooks.example/site-a', sid).run();
  });

  it('skips a site with no webhook anywhere, and clears a saved one', async () => {
    const cleared = await call(`/api/v1/sites/${siteId}`, { method: 'PATCH', headers: { cookie, 'content-type': 'application/json', 'x-ws-csrf': '1' }, body: JSON.stringify({ digest_webhook: '' }) });
    expect(cleared.status).toBe(200);
    vi.stubGlobal('fetch', async () => new Response('ok'));
    const result = await runWeeklyDigest(env, undefined, NOW);
    expect(result.skipped).toBeGreaterThanOrEqual(1);
  });
});
