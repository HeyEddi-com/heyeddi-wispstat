import { env } from 'cloudflare:test';
import { beforeAll, describe, expect, it } from 'vitest';
import { judgeDay } from '../src/api/anomaly';
import { applySchema } from './schema';
import { call, ensureOwnerSession, ensureSite } from './helpers';

// 2026-05-04 is a Monday. Its four earlier Mondays are 04-27, 04-20, 04-13, 04-06.
const SPIKE = '2026-05-04';
const MONDAYS = ['2026-04-06', '2026-04-13', '2026-04-20', '2026-04-27'];

describe('WS-19 anomaly callouts', () => {
  it('judges a day against the same weekday only', () => {
    const history = new Map<string, number>(MONDAYS.map((day) => [day, 100]));
    history.set(SPIKE, 160);
    expect(judgeDay(SPIKE, history)).toEqual({ visitors: 160, baseline: 100, change: 0.6 });
    history.set(SPIKE, 120);
    expect(judgeDay(SPIKE, history)).toBeNull(); // 20% is inside the 30% band
    history.set(SPIKE, 50);
    expect(judgeDay(SPIKE, history)?.change).toBe(-0.5);
  });

  it('needs 3 weeks of history and a baseline of 20 visitors', () => {
    const thin = new Map<string, number>([[MONDAYS[3]!, 100], [MONDAYS[2]!, 100], [SPIKE, 300]]);
    expect(judgeDay(SPIKE, thin)).toBeNull();
    const quiet = new Map<string, number>(MONDAYS.map((day) => [day, 5]));
    quiet.set(SPIKE, 50);
    expect(judgeDay(SPIKE, quiet)).toBeNull();
  });

  describe('endpoint', () => {
    let cookie = '';
    let siteId = '';
    beforeAll(async () => {
      await applySchema();
      cookie = await ensureOwnerSession();
      const site = await ensureSite(cookie, { name: 'Anomaly', domain: 'example.com' });
      siteId = site.siteId;
      const sid = site.sid;
      await env.CORE.prepare(`DELETE FROM stats_daily WHERE sid = ? AND day >= '2026-04-01' AND day <= '2026-05-31'`).bind(sid).run();
      const put = (day: string, dim: string, k: string, visitors: number) =>
        env.CORE.prepare(`INSERT INTO stats_daily (sid, day, dim, k, pv, visitors, events) VALUES (?, ?, ?, ?, ?, ?, 0)`).bind(sid, day, dim, k, visitors, visitors).run();
      for (const day of MONDAYS) {
        await put(day, 'total', '', 100);
        await put(day, 'ref_host', 'news.example', 10);
        await put(day, 'ref_host', 'search.example', 40);
      }
      await put(SPIKE, 'total', '', 190);
      await put(SPIKE, 'ref_host', 'news.example', 90); // +80 vs its baseline
      await put(SPIKE, 'ref_host', 'search.example', 38); // down 2, must not be named for an up day
    });

    it('names the referrers behind a spike', async () => {
      const res = await call(`/api/v1/sites/${siteId}/anomalies?from=2026-05-01&to=2026-05-10`, { headers: { cookie } });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { data: { callouts: Array<{ day: string; direction: string; drivers: Array<{ referrer: string; change: number }> }> } };
      expect(body.data.callouts).toHaveLength(1);
      expect(body.data.callouts[0]).toMatchObject({ day: SPIKE, direction: 'up' });
      expect(body.data.callouts[0]!.drivers).toEqual([{ referrer: 'news.example', change: 80 }]);
    });

    it('needs a sign-in', async () => {
      const res = await call(`/api/v1/sites/${siteId}/anomalies?from=2026-05-01&to=2026-05-10`);
      expect(res.status).toBe(401);
    });
  });
});
