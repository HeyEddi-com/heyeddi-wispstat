import { env } from 'cloudflare:test';
import { beforeAll, describe, expect, it } from 'vitest';
import { applySchema } from './schema';
import { OWNER_EMAIL, OWNER_PASSWORD, call, cookieFrom, ensureOwnerSession, ensureSite } from './helpers';

const H = { 'content-type': 'application/json', 'x-ws-csrf': '1' };

describe('WS-24 teams', () => {
  let cookie = '';
  let siteId = '';
  let otherId = '';
  let inviteUrl = '';
  let memberCookie = '';
  const EMAIL = 'New.Person@Example.com';

  const member = (body: unknown) => call(`/api/v1/sites/${siteId}/members`, { method: 'PUT', headers: { cookie, ...H }, body: JSON.stringify(body) });

  beforeAll(async () => {
    await applySchema();
    cookie = await ensureOwnerSession();
    siteId = (await ensureSite(cookie, { name: 'Team', domain: 'team.example' })).siteId;
    otherId = (await ensureSite(cookie, { name: 'Other', domain: 'other.example' })).siteId;
  });

  it('invites someone who has no account yet and returns a one-time link', async () => {
    const res = await member({ email: EMAIL, role: 'viewer' });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { invite?: { url: string; expires_at: number } };
    expect(body.invite?.url).toMatch(/\/invite\/[A-Za-z0-9_-]{20,}$/);
    inviteUrl = body.invite!.url;
    const list = (await (await call(`/api/v1/sites/${siteId}/members`, { headers: { cookie } })).json()) as { data: Array<{ email: string; role: string; pending: boolean }> };
    expect(list.data).toEqual([{ email: 'new.person@example.com', role: 'viewer', pending: true }]);
  });

  it('lets the invited person set a password once, then sign in in any capitalisation', async () => {
    const token = inviteUrl.split('/invite/')[1]!;
    const peek = await call(`/auth/invite/${token}`);
    expect(((await peek.json()) as { email: string }).email).toBe('new.person@example.com');

    const weak = await call('/auth/invite', { method: 'POST', headers: H, body: JSON.stringify({ token, password: 'short' }) });
    expect(weak.status).toBe(400);
    const ok = await call('/auth/invite', { method: 'POST', headers: H, body: JSON.stringify({ token, password: 'a-long-enough-password' }) });
    expect(ok.status).toBe(200);
    memberCookie = cookieFrom(ok);
    expect(memberCookie).not.toBe('');

    const again = await call('/auth/invite', { method: 'POST', headers: H, body: JSON.stringify({ token, password: 'another-long-password' }) });
    expect(again.status).toBe(400);
    expect((await call(`/auth/invite/${token}`)).status).toBe(404);

    const login = await call('/auth/login', { method: 'POST', headers: H, body: JSON.stringify({ email: 'NEW.PERSON@EXAMPLE.COM', password: 'a-long-enough-password' }) });
    expect(login.status).toBe(200);
  });

  it('gives a viewer read access to that site only, and no writes', async () => {
    expect((await call(`/api/v1/sites/${siteId}/summary`, { headers: { cookie: memberCookie } })).status).toBe(200);
    expect((await call(`/api/v1/sites/${otherId}/summary`, { headers: { cookie: memberCookie } })).status).toBe(403);
    const patch = await call(`/api/v1/sites/${siteId}`, { method: 'PATCH', headers: { cookie: memberCookie, ...H }, body: JSON.stringify({ name: 'Hacked' }) });
    expect(patch.status).toBe(403);
  });

  it('honours an owner role on one site, without making them an owner everywhere', async () => {
    expect((await member({ email: EMAIL.toUpperCase(), role: 'owner' })).status).toBe(200);
    const rename = await call(`/api/v1/sites/${siteId}`, { method: 'PATCH', headers: { cookie: memberCookie, ...H }, body: JSON.stringify({ name: 'Team renamed' }) });
    expect(rename.status).toBe(200);
    const elsewhere = await call(`/api/v1/sites/${otherId}`, { method: 'PATCH', headers: { cookie: memberCookie, ...H }, body: JSON.stringify({ name: 'Nope' }) });
    expect(elsewhere.status).toBe(403);
    const del = await call(`/api/v1/sites/${siteId}`, { method: 'DELETE', headers: { cookie: memberCookie, ...H }, body: JSON.stringify({ confirm: 'team.example' }) });
    expect(del.status).toBe(403);
  });

  it('matches an existing account whatever the capitalisation, and issues no invite for it', async () => {
    const res = await member({ email: OWNER_EMAIL.toUpperCase(), role: 'viewer' });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { invite?: unknown }).invite).toBeUndefined();
    const count = await env.CORE.prepare('SELECT COUNT(*) AS n FROM users WHERE lower(email) = ?').bind(OWNER_EMAIL).first<{ n: number }>();
    expect(count?.n).toBe(1);
    const login = await call('/auth/login', { method: 'POST', headers: H, body: JSON.stringify({ email: OWNER_EMAIL.toUpperCase(), password: OWNER_PASSWORD }) });
    expect(login.status).toBe(200);
  });

  it('removes a pending invite along with the unused account, and the link stops working', async () => {
    const created = await member({ email: 'pending@example.com', role: 'viewer' });
    const url = ((await created.json()) as { invite: { url: string } }).invite.url;
    const removed = await member({ email: 'pending@example.com', remove: true });
    expect(removed.status).toBe(200);
    expect(await env.CORE.prepare("SELECT 1 AS x FROM users WHERE email = 'pending@example.com'").first()).toBeNull();
    expect((await call(`/auth/invite/${url.split('/invite/')[1]}`)).status).toBe(404);
  });

  it('rejects a bad email and a bad role', async () => {
    expect((await member({ email: 'not-an-email', role: 'viewer' })).status).toBe(400);
    expect((await member({ email: 'a@b.example', role: 'admin' })).status).toBe(400);
  });
});
