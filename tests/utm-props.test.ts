import { env } from 'cloudflare:test';
import { beforeAll, describe, expect, it } from 'vitest';
import { closeDay } from '../src/cron/rollup';
import { ensurePartition, suffixFromDay } from '../src/lib/partitions';
import { applySchema } from './schema';
import { call, ensureOwnerSession, ensureSite } from './helpers';

const DAY = '2026-08-10';
const OLD_DAY = '2026-08-11';
const FROM = '2026-08-10';

describe('WS-22 UTM arguments and event properties survive the raw partition', () => {
  let cookie = '';
  let siteId = '';
  let sid = 0;

  const get = async <T>(path: string): Promise<T> => {
    const res = await call(`/api/v1/sites/${siteId}/${path}`, { headers: { cookie } });
    expect(res.status).toBe(200);
    return (await res.json()) as T;
  };

  async function visitor(n: number, utm: { source?: string; medium?: string; campaign?: string; content?: string; term?: string }, pageviews: number) {
    const vh = new Uint8Array(16);
    vh[0] = n;
    vh[1] = 9;
    await env.INGEST.prepare(
      `INSERT INTO vis_20260810 (sid, vh, first_ts, channel, source, medium, campaign, content, term, entry_path) VALUES (?, ?, 100, 'Paid', ?, ?, ?, ?, ?, '/')`
    ).bind(sid, vh, utm.source ?? null, utm.medium ?? null, utm.campaign ?? null, utm.content ?? null, utm.term ?? null).run();
    for (let i = 0; i < pageviews; i++) {
      await env.INGEST.prepare(
        `INSERT INTO ev_20260810 (sid, ts, k, name, path, vh, nv, src) VALUES (?, ?, 0, NULL, '/', ?, ?, 0)`
      ).bind(sid, 100 + i, vh, i === 0 ? 1 : 0).run();
    }
    return vh;
  }

  async function event(vh: Uint8Array, name: string, plan: string | null, value: number | null) {
    await env.INGEST.prepare(
      `INSERT INTO ev_20260810 (sid, ts, k, name, path, vh, nv, value_x100, src, p1) VALUES (?, 200, 1, ?, '/', ?, 0, ?, 0, ?)`
    ).bind(sid, name, vh, value, plan).run();
  }

  beforeAll(async () => {
    await applySchema();
    cookie = await ensureOwnerSession();
    const site = await ensureSite(cookie, { name: 'Utm', domain: 'example.com' });
    siteId = site.siteId;
    sid = site.sid;
    for (const t of ['stats_daily', 'sources_daily', 'goals_daily', 'utm_args_daily', 'props_daily']) {
      await env.CORE.prepare(`DELETE FROM ${t} WHERE sid = ? AND day >= '2026-08-01' AND day <= '2026-08-31'`).bind(sid).run();
    }
    await env.CORE.prepare('DELETE FROM prop_defs WHERE sid = ?').bind(sid).run();
    await env.CORE.prepare("INSERT INTO prop_defs (sid, slot, key, allowed_json) VALUES (?, 1, 'plan', '[\"free\",\"pro\"]')").bind(sid).run();
    await env.CORE.prepare('DELETE FROM utm_links WHERE sid = ?').bind(sid).run();

    await ensurePartition(env.INGEST, suffixFromDay(DAY));
    await env.INGEST.prepare('DELETE FROM ev_20260810 WHERE sid = ?').bind(sid).run();
    await env.INGEST.prepare('DELETE FROM vis_20260810 WHERE sid = ?').bind(sid).run();
    const a = await visitor(1, { source: 'news', medium: 'email', campaign: 'launch', content: 'hero', term: '' }, 2);
    await visitor(2, { source: 'news', medium: 'email', campaign: 'launch', content: 'hero', term: '' }, 1);
    await visitor(3, { source: 'news', medium: 'email', campaign: 'launch', content: 'footer', term: 'sale' }, 3);
    await visitor(4, {}, 1); // untagged, must not appear
    await event(a, 'signup', 'pro', 4900);
    await event(a, 'signup', 'pro', 4900);
    await event(a, 'signup', null, null);
    await event(a, 'signup', 'free', null);

    // A day closed before this feature: only sources_daily knows it.
    await env.CORE.prepare(
      `INSERT INTO sources_daily (sid, day, channel, source, medium, campaign, visitors, pv) VALUES (?, ?, 'Paid', 'ads', 'cpc', 'spring', 7, 11)`
    ).bind(sid, OLD_DAY).run();

    const row = await env.CORE.prepare('SELECT sid, site_id, tz, name, digest_enabled, sessions_enabled FROM sites WHERE sid = ?').bind(sid).first();
    await closeDay(env, row as never, DAY);
    await env.INGEST.prepare('DROP TABLE ev_20260810').run();
    await env.INGEST.prepare('DROP TABLE vis_20260810').run();
  });

  it('keeps all five UTM arguments after the partition is gone', async () => {
    const body = await get<{ data: Array<{ source: string; medium: string; campaign: string; content: string; term: string; visitors: number; pv: number }> }>(
      `utm-args?from=${FROM}&to=${DAY}`
    );
    expect(body.data).toEqual([
      { source: 'news', medium: 'email', campaign: 'launch', content: 'hero', term: '', visitors: 2, pv: 3 },
      { source: 'news', medium: 'email', campaign: 'launch', content: 'footer', term: 'sale', visitors: 1, pv: 3 },
    ]);
  });

  it('falls back to sources_daily for days closed before the table existed', async () => {
    const body = await get<{ data: Array<{ source: string; content: string; term: string; visitors: number }> }>(`utm-args?from=${OLD_DAY}&to=${OLD_DAY}`);
    expect(body.data).toEqual([expect.objectContaining({ source: 'ads', content: '', term: '', visitors: 7 })]);
  });

  it('counts a saved link by every UTM value it sets', async () => {
    for (const link of [
      { label: 'hero', utm_source: 'news', utm_medium: 'email', utm_campaign: 'launch', utm_content: 'hero' },
      { label: 'whole campaign', utm_source: 'news', utm_campaign: 'launch' },
      { label: 'unused', utm_source: 'other', utm_campaign: 'nothing' },
    ]) {
      const res = await call(`/api/v1/sites/${siteId}/utm-links`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie, 'x-ws-csrf': '1' },
        body: JSON.stringify({ base_url: 'https://example.com/pricing', ...link }),
      });
      expect(res.status).toBe(201);
    }
    const body = await get<{ data: Array<{ label: string; visitors: number; pv: number }> }>(`utm-links?from=${FROM}&to=${DAY}`);
    const by = Object.fromEntries(body.data.map((l) => [l.label, l]));
    expect(by['hero']).toMatchObject({ visitors: 2, pv: 3 });
    expect(by['whole campaign']).toMatchObject({ visitors: 3, pv: 6 });
    expect(by['unused']).toMatchObject({ visitors: 0, pv: 0 });
  });

  it('keeps event properties after the partition is gone', async () => {
    const body = await get<{ data: Array<{ event: string; key: string; value: string; visitors: number; value_total: number }> }>(
      `properties?from=${FROM}&to=${DAY}`
    );
    expect(body.data).toEqual([
      { event: 'signup', key: 'plan', value: 'free', visitors: 1, value_total: 0 },
      { event: 'signup', key: 'plan', value: 'pro', visitors: 1, value_total: 98 },
    ]);
  });
});
