import { env } from 'cloudflare:test';
import { beforeAll, describe, expect, it } from 'vitest';
import worker from '../src/index';
import type { Env } from '../src/lib/types';
import { applySchema } from './schema';
import { testCtx } from './helpers';

const SERVICE_KEY = 'd'.repeat(64);
const BASE = 'https://wispstat.test';

/** serviceKey null = the Worker has no SERVICE_KEY secret. */
async function serviceCall(path: string, init: RequestInit = {}, serviceKey: string | null = SERVICE_KEY): Promise<Response> {
  const bindings = { ...(env as unknown as Env) } as Env;
  if (serviceKey === null) delete bindings.SERVICE_KEY;
  else bindings.SERVICE_KEY = serviceKey;
  return worker.fetch(new Request(`${BASE}${path}`, init), bindings, testCtx);
}

describe('service key (x-ws-service)', () => {
  beforeAll(async () => {
    await applySchema();
  });

  it('accepts the right key and lists sites as owner', async () => {
    const res = await serviceCall('/api/v1/sites', { headers: { 'x-ws-service': SERVICE_KEY } });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: unknown[] };
    expect(Array.isArray(body.data)).toBe(true);
  });

  it('rejects a wrong key with 401 invalid_key', async () => {
    const res = await serviceCall('/api/v1/sites', { headers: { 'x-ws-service': 'e'.repeat(64) } });
    expect(res.status).toBe(401);
    const body = (await res.json()) as { error?: { code?: string }; code?: string };
    expect(JSON.stringify(body)).toContain('invalid_key');
  });

  it('rejects an empty header', async () => {
    const res = await serviceCall('/api/v1/sites', { headers: { 'x-ws-service': '' } });
    expect(res.status).toBe(401);
  });

  it('refuses the header when SERVICE_KEY is unset', async () => {
    const res = await serviceCall('/api/v1/sites', { headers: { 'x-ws-service': SERVICE_KEY } }, null);
    expect(res.status).toBe(401);
    expect(JSON.stringify(await res.json())).toContain('invalid_key');
  });

  it('refuses the header when SERVICE_KEY is shorter than 32 characters', async () => {
    const short = 'f'.repeat(31);
    const res = await serviceCall('/api/v1/sites', { headers: { 'x-ws-service': short } }, short);
    expect(res.status).toBe(401);
  });

  it('creates a site, renames it, and reads it in the overview', async () => {
    const created = await serviceCall('/api/v1/sites', {
      method: 'POST',
      headers: { 'x-ws-service': SERVICE_KEY, 'x-ws-csrf': '1', 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Service site', domain: 'service-site.example.org', tz: 'UTC' }),
    });
    expect(created.status).toBe(201);
    const { site_id: siteId, snippet } = (await created.json()) as { site_id: string; snippet: string };
    expect(siteId).toMatch(/^s_[0-9a-hjkmnp-z]{16}$/);
    expect(snippet).toContain(`data-site="${siteId}"`);

    const patched = await serviceCall(`/api/v1/sites/${siteId}`, {
      method: 'PATCH',
      headers: { 'x-ws-service': SERVICE_KEY, 'x-ws-csrf': '1', 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Service site renamed' }),
    });
    expect(patched.status).toBe(200);

    const overview = await serviceCall('/api/v1/overview?from=2026-01-01&to=2026-01-07', {
      headers: { 'x-ws-service': SERVICE_KEY },
    });
    expect(overview.status).toBe(200);
    const body = (await overview.json()) as { data: Array<{ site_id: string; name: string; visitors: number; pv: number }> };
    const card = body.data.find((row) => row.site_id === siteId);
    expect(card?.name).toBe('Service site renamed');
    expect(card?.visitors).toBe(0);
    expect(card?.pv).toBe(0);
  });

  it('still requires x-ws-csrf on writes', async () => {
    const res = await serviceCall('/api/v1/sites', {
      method: 'POST',
      headers: { 'x-ws-service': SERVICE_KEY, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'No csrf', domain: 'no-csrf.example.org' }),
    });
    expect(res.status).toBe(403);
  });
});
