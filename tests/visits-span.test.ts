import { env } from 'cloudflare:test';
import { beforeAll, describe, expect, it } from 'vitest';
import { applySchema } from './schema';
import { ensurePartition, suffixFromDay } from '../src/lib/partitions';
import { visitSpan } from '../src/api/visits';
import { ensureOwnerSession, ensureSite } from './helpers';

describe('WS-04 visit counts past 100', () => {
  const day = '2026-09-10';
  let sid = 0;

  beforeAll(async () => {
    await applySchema();
    const cookie = await ensureOwnerSession();
    sid = (await ensureSite(cookie, { name: 'Span', domain: 'example.com' })).sid;
    await ensurePartition(env.INGEST, suffixFromDay('2026-09-10'));
    await env.INGEST.prepare('DELETE FROM ev_20260910 WHERE sid = ?').bind(sid).run();
    await env.INGEST.prepare('DELETE FROM vis_20260910 WHERE sid = ?').bind(sid).run();
    const statements: D1PreparedStatement[] = [];
    for (let i = 0; i < 150; i++) {
      const vh = new Uint8Array(16);
      vh[0] = i;
      vh[1] = 7;
      statements.push(
        env.INGEST.prepare(`INSERT INTO vis_20260910 (sid, vh, first_ts, channel, entry_path) VALUES (?, ?, 100, 'Direct', '/')`).bind(sid, vh),
        env.INGEST.prepare(`INSERT INTO ev_20260910 (sid, ts, k, name, path, vh, nv, src) VALUES (?, 100, 0, NULL, '/', ?, 1, 0)`).bind(sid, vh),
        env.INGEST.prepare(`INSERT INTO ev_20260910 (sid, ts, k, name, path, vh, nv, src) VALUES (?, 110, 0, NULL, '/b', ?, 0, 0)`).bind(sid, vh),
      );
    }
    for (let i = 0; i < statements.length; i += 50) await env.INGEST.batch(statements.slice(i, i + 50));
  });

  it('counts every visit and pageview, while the list stays capped at 100', async () => {
    const site = { sid, tz: 'UTC', domains: '["example.com"]' } as never;
    const body = await visitSpan(env, site, day, day, { limit: 100 });
    expect(body.series[0]).toMatchObject({ day, visits: 150, pv: 300 });
    expect(body.data).toHaveLength(100);
  });
});
