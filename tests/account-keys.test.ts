import { env } from 'cloudflare:test';
import { beforeAll, describe, expect, it } from 'vitest';
import worker from '../src/index';
import type { Env } from '../src/lib/types';
import { applySchema } from './schema';
import { call, ensureOwnerSession, testCtx } from './helpers';

const BASE = 'https://wispstat.test';
const CSRF = { 'x-ws-csrf': '1', 'content-type': 'application/json' };

function withKey(key: string, path: string, init: RequestInit = {}) {
  const headers = { 'x-ws-service': key, ...CSRF, ...(init.headers as Record<string, string> | undefined) };
  return worker.fetch(new Request(`${BASE}${path}`, { ...init, headers }), env as unknown as Env, testCtx);
}

describe('account keys', () => {
  let cookie = '';
  let key = '';
  let keyId = '';

  beforeAll(async () => {
    await applySchema();
    cookie = await ensureOwnerSession();
    const res = await call('/api/v1/account/keys', { method: 'POST', headers: { cookie, ...CSRF }, body: JSON.stringify({ label: 'platform' }) });
    expect(res.status).toBe(201);
    ({ key, key_id: keyId } = (await res.json()) as { key: string; key_id: string });
  });

  it('shows the key once and never lists the secret', async () => {
    expect(key.startsWith('wsa_')).toBe(true);
    const res = await call('/api/v1/account/keys', { headers: { cookie } });
    const text = await res.text();
    expect(text).toContain('platform');
    expect(text).not.toContain(key);
    expect(text).not.toContain('key_hash');
  });

  it('adds a site, reads numbers, and makes a share link for an iframe', async () => {
    const made = await withKey(key, '/api/v1/sites', { method: 'POST', body: JSON.stringify({ name: 'Made by key', domain: 'made-by-key.example.com' }) });
    expect(made.status).toBe(201);
    const { site_id } = (await made.json()) as { site_id: string };
    expect((await withKey(key, '/api/v1/overview')).status).toBe(200);
    expect((await withKey(key, `/api/v1/sites/${site_id}/summary`)).status).toBe(200);
    const share = await withKey(key, `/api/v1/sites/${site_id}/api-keys`, { method: 'POST', body: JSON.stringify({ kind: 'share', label: 'iframe' }) });
    expect(share.status).toBe(201);
    const { key: shareKey } = (await share.json()) as { key: string };
    const embed = await call(`/api/v1/sites/${site_id}/summary`, { headers: { 'x-ws-key': shareKey } });
    expect(embed.status).toBe(200);
  });

  it('cannot make or revoke account keys', async () => {
    expect((await withKey(key, '/api/v1/account/keys', { method: 'POST', body: '{}' })).status).toBe(403);
    expect((await withKey(key, `/api/v1/account/keys/${keyId}`, { method: 'DELETE' })).status).toBe(403);
    expect((await withKey(key, '/api/v1/account/keys')).status).toBe(403);
  });

  it('refuses a wrong key and a signed-out request', async () => {
    expect((await withKey('wsa_' + 'x'.repeat(40), '/api/v1/sites')).status).toBe(401);
    expect((await call('/api/v1/account/keys', { method: 'POST', headers: CSRF, body: '{}' })).status).toBe(401);
  });

  it('stops working once revoked', async () => {
    const res = await call(`/api/v1/account/keys/${keyId}`, { method: 'DELETE', headers: { cookie, ...CSRF } });
    expect(res.status).toBe(200);
    expect((await withKey(key, '/api/v1/sites')).status).toBe(401);
    expect((await call(`/api/v1/account/keys/${keyId}`, { method: 'DELETE', headers: { cookie, ...CSRF } })).status).toBe(404);
  });
});
