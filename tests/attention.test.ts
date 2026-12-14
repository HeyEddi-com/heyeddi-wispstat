import { env } from 'cloudflare:test';
import { beforeAll, describe, expect, it } from 'vitest';
import { applySchema } from './schema';
import { call, ensureOwnerSession, ensureSite } from './helpers';

const DAY = '2026-06-15';

describe('WS-20 attention signals', () => {
  let cookie = '';
  let siteId = '';
  let sid = 0;

  beforeAll(async () => {
    await applySchema();
    cookie = await ensureOwnerSession();
    const site = await ensureSite(cookie, { name: 'Attention', domain: 'example.com' });
    siteId = site.siteId;
    sid = site.sid;
    for (const t of ['scroll_daily', 'stats_daily']) {
      await env.CORE.prepare(`DELETE FROM ${t} WHERE sid = ? AND day = ?`).bind(sid, DAY).run();
    }
    const view = (path: string, pv: number) =>
      env.CORE.prepare(`INSERT INTO stats_daily (sid, day, dim, k, pv, visitors, events) VALUES (?, ?, 'path', ?, ?, ?, 0)`).bind(sid, DAY, path, pv, pv).run();
    const scroll = (path: string, depth: number, events: number) =>
      env.CORE.prepare(`INSERT INTO scroll_daily (sid, day, path, depth, events) VALUES (?, ?, ?, ?, ?)`).bind(sid, DAY, path, depth, events).run();
    await view('/long-and-ignored', 200);
    await scroll('/long-and-ignored', 25, 60);
    await scroll('/long-and-ignored', 50, 10);
    await view('/long-and-read', 200);
    await scroll('/long-and-read', 25, 150);
    await scroll('/long-and-read', 50, 120);
    await view('/short-page', 300); // fits the window: almost no scroll events
    await scroll('/short-page', 25, 3);
    await view('/quiet', 10); // too few views
    await scroll('/quiet', 25, 8);
  });

  it('flags only busy, long pages that few readers get halfway down', async () => {
    const res = await call(`/api/v1/sites/${siteId}/attention?from=${DAY}&to=${DAY}`, { headers: { cookie } });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { pages: Array<{ path: string; views: number; reach_50: number }> } };
    expect(body.data.pages.map((page) => page.path)).toEqual(['/long-and-ignored']);
    expect(body.data.pages[0]).toMatchObject({ views: 200, reach_50: 0.05 });
  });

  it('needs a sign-in', async () => {
    const res = await call(`/api/v1/sites/${siteId}/attention?from=${DAY}&to=${DAY}`);
    expect(res.status).toBe(401);
  });
});
