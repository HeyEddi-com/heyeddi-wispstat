import { env } from 'cloudflare:test';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { applySchema } from './schema';
import { generateToken, sha256 } from '../src/lib/utils';
import { localDayEndSec } from '../src/lib/dates';
import { saltTtlSec } from '../src/lib/salt';
import { runHourly } from '../src/cron/rollup';
import { ensurePartition, suffixFromDay } from '../src/lib/partitions';
import { enforceLimits } from '../src/lib/ratelimit';
import { frameableEmbed } from '../src/lib/embed-headers';
import { handleCollector } from '../src/collector';
import { isAutoEvent } from '../src/lib/auto-events';
import { getLocalDate } from '../src/lib/utils';
import { call, ensureOwnerSession, ensureSite, TEST_UA } from './helpers';

describe('WS-02 server events attribute through /t tokens', () => {
  let cookie = '';
  let siteId = '';
  let sid = 0;

  beforeAll(async () => {
    await applySchema();
    cookie = await ensureOwnerSession();
    const site = await ensureSite(cookie, { name: 'P0', domain: 'example.com' });
    siteId = site.siteId;
    sid = site.sid;
  });

  it('attributes a server event that carries a token minted by /t', async () => {
    const minted = await call('/t', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'user-agent': TEST_UA, 'cf-connecting-ip': '203.0.113.7' },
      body: JSON.stringify({ s: siteId, p: '/pricing' }),
    });
    expect(minted.status).toBe(200);
    const { visit_token } = (await minted.json()) as { visit_token: string };

    const secret = generateToken(16);
    await env.CORE.prepare(`
      INSERT INTO api_keys (key_id, sid, kind, label, key_hash, scopes, allowed_origins, created_at)
      VALUES (?, ?, 'server', 'p0', ?, '["server"]', '[]', ?)
    `).bind('k_p0', sid, await sha256(secret), Math.floor(Date.now() / 1000)).run();

    const res = await call('/api/v1/server/events', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer wss_${siteId}_${secret}` },
      body: JSON.stringify({ event: 'purchase', value: 10, idempotency_key: 'p0_e2e', visit_token }),
    });
    expect(res.status).toBe(202);
    const body = (await res.json()) as { attributed: boolean };
    expect(body.attributed).toBe(true);
  });
});

describe('WS-03 salt lifetime follows the site-local day', () => {
  it('outlives local midnight for a site at UTC-8', () => {
    const tz = 'America/Los_Angeles';
    const day = '2026-01-15';
    const dayEnd = localDayEndSec(day, tz);
    expect(new Date(dayEnd * 1000).toISOString()).toBe('2026-01-16T08:00:00.000Z');
    const localStart = Date.parse('2026-01-15T08:00:00Z') / 1000;
    const ttl = saltTtlSec(day, tz, localStart);
    expect(localStart + ttl).toBeGreaterThanOrEqual(dayEnd + 6 * 3600 - 1);
  });

  it('still works for a site east of UTC', () => {
    const tz = 'Asia/Tokyo';
    const day = '2026-01-15';
    const now = Date.parse('2026-01-14T15:00:00Z') / 1000;
    const ttl = saltTtlSec(day, tz, now);
    expect(now + ttl).toBeGreaterThanOrEqual(localDayEndSec(day, tz) + 6 * 3600 - 1);
  });
});

describe('WS-01 / WS-06 hourly cron', () => {
  const day = '2026-10-05';
  const nowSec = Date.parse(`${day}T12:00:00Z`) / 1000;
  let sid = 0;
  let vh: Uint8Array;

  async function addPageview(ts: number, path: string) {
    await env.INGEST.prepare(
      `INSERT INTO ev_20261005 (sid, ts, k, name, path, vh, nv, goal_id, value_x100, src) VALUES (?, ?, 0, NULL, ?, ?, 0, NULL, NULL, 0)`
    ).bind(sid, ts, path, vh).run();
  }
  async function totalPv() {
    const row = await env.CORE.prepare(
      "SELECT pv FROM stats_daily WHERE sid = ? AND day = ? AND dim = 'total'"
    ).bind(sid, day).first<{ pv: number }>();
    return row?.pv;
  }

  beforeAll(async () => {
    await applySchema();
    const cookie = await ensureOwnerSession();
    sid = (await ensureSite(cookie, { name: 'Cron', domain: 'example.com' })).sid;
    vh = crypto.getRandomValues(new Uint8Array(16));
    await ensurePartition(env.INGEST, suffixFromDay(day));
    await env.INGEST.prepare('DELETE FROM ev_20261005 WHERE sid = ?').bind(sid).run();
    await env.INGEST.prepare('DELETE FROM vis_20261005 WHERE sid = ?').bind(sid).run();
    await env.INGEST.prepare(
      `INSERT INTO vis_20261005 (sid, vh, first_ts, channel, source, medium, campaign, entry_path, country, lang, device, browser, os) VALUES (?, ?, 1, 'Direct', '', '', '', '/', 'US', 'en', 'desktop', 'chrome', 'windows')`
    ).bind(sid, vh).run();
    await env.CORE.prepare('DELETE FROM stats_daily WHERE sid = ? AND day = ?').bind(sid, day).run();
    await env.CORE.prepare("DELETE FROM rollup_state WHERE job = 'day_close' AND scope = ?").bind(`${sid}:${day}`).run();
  });

  it('WS-01: shows today before the day is over', async () => {
    await addPageview(nowSec - 100, '/');
    await addPageview(nowSec - 50, '/pricing');
    await runHourly(env, nowSec);
    expect(await totalPv()).toBe(2);
  });

  it('WS-06: skips a day whose partition has not changed, rebuilds when it has', async () => {
    await env.CORE.prepare("UPDATE stats_daily SET pv = 999 WHERE sid = ? AND day = ? AND dim = 'total'").bind(sid, day).run();
    await runHourly(env, nowSec + 3600);
    expect(await totalPv()).toBe(999);

    await addPageview(nowSec + 10, '/new');
    await runHourly(env, nowSec + 7200);
    expect(await totalPv()).toBe(3);
  });
});

describe('WS-05 beacon limits make no KV writes', () => {
  it('counts in memory only', async () => {
    const limits = { perSiteLimit: 100, perSitePeriod: 60, perIpLimit: 100, perIpPeriod: 60 };
    const site = `s${Math.random().toString(36).slice(2, 10)}`;
    for (let i = 0; i < 3; i++) {
      expect(await enforceLimits(env, site, '203.0.113.9', 1_000 + i, limits)).toBe(true);
    }
    const listed = await env.SALTS.list({ prefix: 'rl:' });
    expect(listed.keys).toEqual([]);
  });
});

describe('WS-09 login hardening', () => {
  const login = (email: string, ip: string, body?: string) =>
    call('/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip },
      body: body ?? JSON.stringify({ email, password: 'wrong-password-123' }),
    });

  beforeAll(async () => {
    await applySchema();
    await ensureOwnerSession();
  });

  // The throttle uses a fixed one-minute window. Pin the clock to 5 seconds into a window so a
  // minute rollover in the middle of a test cannot split the failures into two buckets.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Math.floor(Date.now() / 60000) * 60000 + 5000);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('answers 429 once five attempts failed within a minute', async () => {
    for (let i = 0; i < 5; i++) {
      expect((await login('nobody@example.com', '198.51.100.9')).status).toBe(401);
    }
    expect((await login('nobody@example.com', '198.51.100.9')).status).toBe(429);
  });

  it('throttles one email across many addresses', async () => {
    for (let i = 0; i < 5; i++) {
      await login('victim@example.com', `192.0.2.${i + 1}`);
    }
    expect((await login('victim@example.com', '192.0.2.200')).status).toBe(429);
  });

  it('throttles one address spraying many emails', async () => {
    for (let i = 0; i < 5; i++) {
      await login(`spray${i}@example.com`, '198.51.100.123');
    }
    expect((await login('spray9@example.com', '198.51.100.123')).status).toBe(429);
  });

  it('answers 400 for a malformed body', async () => {
    expect((await login('', '198.51.100.77', '{not json')).status).toBe(400);
  });

  it('still lets the owner in', async () => {
    const res = await call('/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'cf-connecting-ip': '198.51.100.50' },
      body: JSON.stringify({ email: 'owner@example.com', password: 'correct-horse' }),
    });
    expect(res.status).toBe(200);
  });
});

describe('WS-10 share keys are scoped', () => {
  let cookie = '';
  let siteId = '';

  async function makeKey(kind: string): Promise<string> {
    const res = await call(`/api/v1/sites/${siteId}/api-keys`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie, 'x-ws-csrf': '1' },
      body: JSON.stringify({ label: kind, kind }),
    });
    expect(res.status).toBe(201);
    return ((await res.json()) as { key: string }).key;
  }
  const get = (path: string, key: string) => call(path, { headers: { 'x-ws-key': key } });

  beforeAll(async () => {
    await applySchema();
    cookie = await ensureOwnerSession();
    siteId = (await ensureSite(cookie, { name: 'Share', domain: 'example.com' })).siteId;
  });

  it('lets a share key read the headline reports only', async () => {
    const key = await makeKey('share');
    const base = `/api/v1/sites/${siteId}`;
    for (const path of ['summary', 'timeseries?metric=visitors', 'sources']) {
      expect((await get(`${base}/${path}`, key)).status).toBe(200);
    }
    for (const path of ['visits', 'heatmap', 'funnels', 'goals', 'api-keys', 'breakdown?by=path']) {
      expect((await get(`${base}/${path}`, key)).status).toBe(403);
    }
    expect((await get('/api/v1/budget', key)).status).toBe(403);
  });

  it('keeps full read keys working', async () => {
    const key = await makeKey('read');
    expect((await get(`/api/v1/sites/${siteId}/visits?day=2026-10-01`, key)).status).toBe(200);
  });

  it('lets the embed page be framed and nothing else', () => {
    const upstream = new Response('<html></html>', {
      headers: { 'x-frame-options': 'DENY', 'content-security-policy': "default-src 'self'; frame-ancestors 'none'" },
    });
    const embed = frameableEmbed(new Request('https://x.test/embed/s_abc'), upstream);
    expect(embed.headers.get('x-frame-options')).toBeNull();
    expect(embed.headers.get('content-security-policy')).toContain('frame-ancestors *');
    const other = frameableEmbed(new Request('https://x.test/sites'), upstream);
    expect(other.headers.get('x-frame-options')).toBe('DENY');
  });
});

describe('WS-08 beacon path costs', () => {
  it('creates a partition once per isolate', async () => {
    const suffix = '20260301';
    let calls = 0;
    const db = new Proxy(env.INGEST, {
      get(target, prop) {
        if (prop === 'batch' || prop === 'prepare') calls += 1;
        const value = Reflect.get(target, prop);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    await ensurePartition(db, suffix);
    const first = calls;
    expect(first).toBeGreaterThan(0);
    await ensurePartition(db, suffix);
    await ensurePartition(db, suffix);
    expect(calls).toBe(first);
  });

  it('hands the D1 write to waitUntil', async () => {
    await applySchema();
    const cookie = await ensureOwnerSession();
    const { siteId } = await ensureSite(cookie, { name: 'Wait', domain: 'example.com' });
    const handed: Promise<unknown>[] = [];
    const res = await handleCollector(
      new Request('https://example.com/e', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://example.com', 'user-agent': TEST_UA, 'cf-connecting-ip': '203.0.113.44' },
        body: JSON.stringify({ s: siteId, k: 'pv', p: '/wait' }),
      }),
      env,
      { waitUntil: (p: Promise<unknown>) => void handed.push(p) }
    );
    expect(res.status).toBe(204);
    expect(handed).toHaveLength(1);
    await handed[0];
  });
});

describe('WS-07 auto events are not custom events', () => {
  it('classifies tracker events', () => {
    for (const name of ['hm.3.4', 'scroll.50', 'outbound:github.com', 'file_download:a.pdf', 'form_submit']) {
      expect(isAutoEvent(name)).toBe(true);
    }
    for (const name of ['signup', 'scroll', 'hm.x', 'outbound', 'purchase']) {
      expect(isAutoEvent(name)).toBe(false);
    }
  });

  it('stores them as kind 2 and never matches a goal', async () => {
    await applySchema();
    const cookie = await ensureOwnerSession();
    const { siteId, sid } = await ensureSite(cookie, { name: 'Auto', domain: 'example.com' });
    const goal = await call(`/api/v1/sites/${siteId}/goals`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie, 'x-ws-csrf': '1' },
      body: JSON.stringify({ name: 'Any scroll', kind: 'event', match_type: 'prefix', pattern: 'scroll' }),
    });
    expect(goal.status).toBe(201);
    const send = (n: string) => call('/e', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'user-agent': TEST_UA, 'cf-connecting-ip': '203.0.113.61' },
      body: JSON.stringify({ s: siteId, k: 'ev', p: '/auto', n }),
    });
    await send('scroll.50');
    await send('signup');
    const day = getLocalDate(Math.floor(Date.now() / 1000), 'UTC');
    const table = `ev_${suffixFromDay(day)}`;
    const rows = await env.INGEST.prepare(`SELECT name, k, goal_id FROM ${table} WHERE sid = ? AND path = '/auto' ORDER BY id`)
      .bind(sid).all<{ name: string; k: number; goal_id: number | null }>();
    const byName = Object.fromEntries(rows.results.map((r) => [r.name, r]));
    expect(byName['scroll.50']).toMatchObject({ k: 2, goal_id: null });
    expect(byName['signup']).toMatchObject({ k: 1 });
  });
});

describe('share links stay visible in Settings', () => {
  let cookie = '';
  let siteId = '';
  const post = (kind: string) =>
    call(`/api/v1/sites/${siteId}/api-keys`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie, 'x-ws-csrf': '1' },
      body: JSON.stringify({ label: `${kind} listed`, kind }),
    });

  beforeAll(async () => {
    await applySchema();
    cookie = await ensureOwnerSession();
    siteId = (await ensureSite(cookie, { name: 'Shares', domain: 'example.com' })).siteId;
  });

  it('lists the token of a share link and of nothing else', async () => {
    const share = (await (await post('share')).json()) as { key_id: string; key: string };
    const read = (await (await post('read')).json()) as { key_id: string; key: string };
    const listed = await call(`/api/v1/sites/${siteId}/api-keys`, { headers: { cookie } });
    const rows = ((await listed.json()) as { data: Array<{ key_id: string; scopes: string[]; share_key: string | null }> }).data;
    const shareRow = rows.find((r) => r.key_id === share.key_id)!;
    const readRow = rows.find((r) => r.key_id === read.key_id)!;
    expect(shareRow.share_key).toBe(share.key);
    expect(shareRow.scopes).toEqual(['share']);
    expect(readRow.share_key).toBeNull();
    expect(JSON.stringify(rows)).not.toContain(read.key);
  });
});
