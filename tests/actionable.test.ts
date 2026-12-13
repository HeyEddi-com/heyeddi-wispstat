import { env } from 'cloudflare:test';
import { beforeAll, describe, expect, it } from 'vitest';
import { applySchema } from './schema';
import { call, ensureOwnerSession, ensureSite } from './helpers';

const FROM = '2026-10-08';
const TO = '2026-10-14';
const PREV_DAY = '2026-10-03';
const CUR_DAY = '2026-10-10';

describe('actionable data (WS-15, WS-16, WS-17)', () => {
  let cookie = '';
  let siteId = '';
  let sid = 0;

  const get = async <T>(path: string): Promise<T> => {
    const res = await call(`/api/v1/sites/${siteId}/${path}`, { headers: { cookie } });
    expect(res.status).toBe(200);
    return (await res.json()) as T;
  };
  const stat = (day: string, dim: string, k: string, pv: number, visitors: number, events = 0) =>
    env.CORE.prepare('INSERT INTO stats_daily (sid, day, dim, k, pv, visitors, events) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(sid, day, dim, k, pv, visitors, events);

  beforeAll(async () => {
    await applySchema();
    cookie = await ensureOwnerSession();
    const site = await ensureSite(cookie, { name: 'Actionable', domain: 'example.com' });
    siteId = site.siteId;
    sid = site.sid;
    for (const table of ['stats_daily', 'goals_daily', 'sessions_daily', 'sources_daily']) {
      await env.CORE.prepare(`DELETE FROM ${table} WHERE sid = ? AND day >= '2026-10-01' AND day <= '2026-10-31'`).bind(sid).run();
    }
    await env.CORE.batch([
      stat(PREV_DAY, 'total', '', 100, 50, 10),
      stat(CUR_DAY, 'total', '', 150, 60, 30),
      // pages: /a grows, /b shrinks, /c is new, /d is gone
      stat(PREV_DAY, 'path', '/a', 10, 5), stat(CUR_DAY, 'path', '/a', 40, 20),
      stat(PREV_DAY, 'path', '/b', 50, 25), stat(CUR_DAY, 'path', '/b', 20, 10),
      stat(CUR_DAY, 'path', '/c', 30, 15),
      stat(PREV_DAY, 'path', '/d', 12, 6),
      stat(PREV_DAY, 'country', 'US', 60, 30), stat(CUR_DAY, 'country', 'US', 60, 30),
      env.CORE.prepare(`INSERT INTO goals_daily (sid, day, goal_id, channel, source, medium, campaign, converters, conversions, value_x100)
        VALUES (?, ?, 1, 'Direct', '', '', '', 2, 2, 1000), (?, ?, 1, 'Direct', '', '', '', 6, 8, 5000), (?, ?, 1, 'Organic Search', 'google', '', '', 1, 1, 100)`)
        .bind(sid, PREV_DAY, sid, CUR_DAY, sid, CUR_DAY),
      env.CORE.prepare(`INSERT INTO sources_daily (sid, day, channel, source, medium, campaign, visitors, pv)
        VALUES (?, ?, 'Direct', '', '', '', 20, 30), (?, ?, 'Direct', '', '', '', 40, 60), (?, ?, 'Organic Search', 'google', '', '', 20, 25)`)
        .bind(sid, PREV_DAY, sid, CUR_DAY, sid, CUR_DAY),
      // sessions: / is busy and bounces, /pricing converts, /rare is small
      env.CORE.prepare(`INSERT INTO sessions_daily (sid, day, dim, k, sessions, pv, bounces, dur_s_sum, dur_n) VALUES
        (?, ?, 'path-entry', '/', 100, 120, 90, 300, 10),
        (?, ?, 'path-entry', '/pricing', 40, 120, 8, 900, 32),
        (?, ?, 'path-entry', '/rare', 3, 3, 3, 0, 0),
        (?, ?, 'channel', 'Direct', 100, 200, 60, 1000, 40)`)
        .bind(sid, CUR_DAY, sid, CUR_DAY, sid, CUR_DAY, sid, CUR_DAY),
    ]);
    await env.CORE.prepare('UPDATE sites SET sessions_enabled = 1 WHERE sid = ?').bind(sid).run();
  });

  it('WS-15: summary compares events and conversions with the prior period', async () => {
    const body = await get<{ data: { delta: Record<string, number | null>; reporting_currency: string } }>(`summary?from=${FROM}&to=${TO}`);
    expect(body.data.delta.events).toBeCloseTo(2, 5); // 10 -> 30
    expect(body.data.delta.conversions).toBeCloseTo(3.5, 5); // 2 -> 9
    expect(body.data.reporting_currency).toBe('USD');
  });

  it('WS-16: movers list the biggest gains and losses with absolute and percent change', async () => {
    const body = await get<{ data: Array<{ dim: string; gains: Array<{ k: string; change: number; pct: number | null }>; losses: Array<{ k: string; change: number }> }> }>(
      `movers?from=${FROM}&to=${TO}`
    );
    const pages = body.data.find((d) => d.dim === 'path')!;
    expect(pages.gains.map((r) => r.k)).toEqual(['/a', '/c']);
    expect(pages.gains[0]).toMatchObject({ change: 30, pct: 3 });
    expect(pages.gains[1]).toMatchObject({ change: 30, pct: null }); // new page
    expect(pages.losses.map((r) => r.k)).toEqual(['/b', '/d']);
    const channels = body.data.find((d) => d.dim === 'channel')!;
    expect(channels.gains.map((r) => r.k)).toContain('Direct');
    const countries = body.data.find((d) => d.dim === 'country')!;
    expect(countries.gains).toEqual([]);
    expect(countries.losses).toEqual([]);
  });

  it('WS-17: landing pages show bounce and flag busy pages that bounce', async () => {
    const body = await get<{ data: { enabled: boolean; pages: Array<{ path: string; sessions: number; bounce_rate: number; avg_duration_s: number | null; attention: boolean }>; channels: Array<{ channel: string; visitors: number; converters: number; conversion_rate: number }> } }>(
      `landing?from=${FROM}&to=${TO}`
    );
    expect(body.data.enabled).toBe(true);
    const home = body.data.pages.find((p) => p.path === '/')!;
    expect(home).toMatchObject({ sessions: 100, bounce_rate: 0.9, avg_duration_s: 30, attention: true });
    expect(body.data.pages.find((p) => p.path === '/pricing')!.attention).toBe(false);
    expect(body.data.pages.find((p) => p.path === '/rare')!.attention).toBe(false); // too small to judge
    expect(body.data.pages[0]!.path).toBe('/');
    const direct = body.data.channels.find((c) => c.channel === 'Direct')!;
    expect(direct).toMatchObject({ visitors: 40, converters: 6 });
    expect(direct.conversion_rate).toBeCloseTo(0.15, 5);
  });

  it('WS-17: reports disabled sessions instead of an empty table', async () => {
    await env.CORE.prepare('UPDATE sites SET sessions_enabled = 0 WHERE sid = ?').bind(sid).run();
    const body = await get<{ data: { enabled: boolean } }>(`landing?from=${FROM}&to=${TO}`);
    expect(body.data.enabled).toBe(false);
    await env.CORE.prepare('UPDATE sites SET sessions_enabled = 1 WHERE sid = ?').bind(sid).run();
  });
});
