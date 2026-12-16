import { env } from 'cloudflare:test';
import { beforeAll, describe, expect, it } from 'vitest';
import { sessionRollup } from '../src/cron/sessions';
import { hashCid } from '../src/lib/consent';
import { ensurePartition, partitionTables, suffixFromDay } from '../src/lib/partitions';
import { isBot, parseUserAgent } from '../src/lib/visitor';
import { applySchema } from './schema';
import { TEST_UA, call, ensureOwnerSession, ensureSite } from './helpers';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const IPAD = 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const ANDROID_PHONE = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';
const ANDROID_TABLET = 'Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const MAC_SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';
const EDGE = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 Edg/120.0.0.0';
const FIREFOX_LINUX = 'Mozilla/5.0 (X11; Linux x86_64; rv:121.0) Gecko/20100101 Firefox/121.0';

describe('WS-36 user agent parsing', () => {
  it.each([
    [IPHONE, { device: 'mobile', browser: 'safari', os: 'ios' }],
    [IPAD, { device: 'tablet', browser: 'safari', os: 'ios' }],
    [ANDROID_PHONE, { device: 'mobile', browser: 'chrome', os: 'android' }],
    [ANDROID_TABLET, { device: 'tablet', browser: 'chrome', os: 'android' }],
    [MAC_SAFARI, { device: 'desktop', browser: 'safari', os: 'macos' }],
    [EDGE, { device: 'desktop', browser: 'edge', os: 'windows' }],
    [FIREFOX_LINUX, { device: 'desktop', browser: 'firefox', os: 'linux' }],
  ])('classifies %s', (ua, expected) => {
    expect(parseUserAgent(ua)).toEqual(expected);
  });

  it('treats empty and crawler agents as bots, and real browsers as people', () => {
    expect(isBot('')).toBe(true);
    expect(isBot('Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)')).toBe(true);
    expect(isBot('curl/8.4.0')).toBe(true);
    expect(isBot('Mozilla/5.0 HeadlessChrome/120.0.0.0')).toBe(true);
    expect(isBot(TEST_UA)).toBe(false);
    expect(isBot(IPHONE)).toBe(false);
  });
});

describe('WS-36 sessions, visits and forget', () => {
  const DAY = '2026-09-20';
  let cookie = '';
  let siteId = '';
  let sid = 0;
  const A = new Uint8Array(16).fill(0xa1);
  const B = new Uint8Array(16).fill(0xb2);
  const hex = (bytes: Uint8Array) => Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');

  beforeAll(async () => {
    await applySchema();
    cookie = await ensureOwnerSession();
    const site = await ensureSite(cookie, { name: 'Coverage', domain: 'example.com' });
    siteId = site.siteId;
    sid = site.sid;
    const suffix = suffixFromDay(DAY);
    await ensurePartition(env.INGEST, suffix);
    const { ev, vis } = partitionTables(suffix);
    await env.INGEST.prepare(`DELETE FROM ${ev} WHERE sid = ?`).bind(sid).run();
    await env.INGEST.prepare(`DELETE FROM ${vis} WHERE sid = ?`).bind(sid).run();
    // A: two pageviews a minute apart, then a pageview 50 minutes later (a second session). B: one pageview.
    const hit = (vh: Uint8Array, ts: number, k: number, name: string | null) =>
      env.INGEST.prepare(`INSERT INTO ${ev} (sid, ts, k, name, path, vh, nv, src) VALUES (?, ?, ?, ?, '/', ?, 0, 0)`).bind(sid, ts, k, name, vh).run();
    await hit(A, 1000, 0, null);
    await hit(A, 1060, 0, null);
    await hit(A, 1060 + 3000, 0, null);
    await hit(B, 2000, 0, null);
    for (const [vh, channel] of [[A, 'Direct'], [B, 'Organic Search']] as const) {
      await env.INGEST.prepare(`INSERT INTO ${vis} (sid, vh, first_ts, channel, entry_path, country, device) VALUES (?, ?, 1000, ?, '/', 'US', 'desktop')`).bind(sid, vh, channel).run();
    }
  });

  it('splits a visitor into sessions after 30 minutes and counts bounces and duration', async () => {
    const { ev, vis } = partitionTables(suffixFromDay(DAY));
    const rows = await sessionRollup(env, sid, ev, vis);
    const total = rows.find((row) => row.dim === 'total')!;
    expect(total).toMatchObject({ sessions: 3, pv: 4, bounces: 2, dur_s_sum: 60, dur_n: 1 });
    const direct = rows.find((row) => row.dim === 'channel' && row.k === 'Direct')!;
    expect(direct).toMatchObject({ sessions: 2, pv: 3 });
  });

  it('lists visits and filters by minimum duration', async () => {
    const all = await call(`/api/v1/sites/${siteId}/visits?day=${DAY}`, { headers: { cookie } });
    expect(all.status).toBe(200);
    const body = (await all.json()) as { data: Array<{ vh: string; duration_s: number; session_index: number }>; total_matched: number };
    expect(body.data.length).toBe(3);
    const long = await call(`/api/v1/sites/${siteId}/visits?day=${DAY}&min_duration=30`, { headers: { cookie } });
    const longBody = (await long.json()) as { data: Array<{ vh: string; duration_s: number }> };
    expect(longBody.data.map((row) => [row.vh.toLowerCase(), row.duration_s])).toEqual([[hex(A), 60]]);
    expect((await call(`/api/v1/sites/${siteId}/visits?day=${DAY}&min_duration=-1`, { headers: { cookie } })).status).toBe(400);
  });

  it('forgets a consented visitor and answers a null body with 400', async () => {
    await env.CORE.prepare('UPDATE sites SET consent_mode = 1 WHERE sid = ?').bind(sid).run();
    const cid = 'c'.repeat(32);
    const bytes = await hashCid('b'.repeat(32), sid, cid);
    await env.CORE.prepare(`
      INSERT OR REPLACE INTO consented_visitors (sid, cid_hash, first_day, first_channel, last_day, active_days) VALUES (?, ?, ?, 'Direct', ?, 1)
    `).bind(sid, bytes, DAY, DAY).run();
    const post = (body: string) => call('/c/forget', { method: 'POST', headers: { 'content-type': 'application/json' }, body });
    expect((await post(JSON.stringify({ s: siteId, cid }))).status).toBe(200);
    expect(await env.CORE.prepare('SELECT 1 AS x FROM consented_visitors WHERE sid = ? AND cid_hash = ?').bind(sid, bytes).first()).toBeNull();
    expect((await post('null')).status).toBe(400);
    expect((await post(JSON.stringify({ s: siteId, cid: 'short' }))).status).toBe(400);
  });
});
