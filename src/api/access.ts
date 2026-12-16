/**
 * Session, read-key and service-key authorization for /api/v1.
 */

import type { Env, Site } from '../lib/types';
import { authenticate } from '../auth/providers';
import { errorResponse, isValidSiteId, sha256, timingSafeEqual } from '../lib/utils';
import { sessionCookieName } from '../auth/cookies';

export interface UserPrincipal {
  kind: 'user';
  userId: string;
  role: 'owner' | 'viewer';
  authTime: number;
  /** Set when the role is owner only because the user owns this one site. */
  siteOwner?: boolean;
}

export interface KeyPrincipal {
  kind: 'key';
  sid: number;
  siteId: string;
  scopes: string[];
}

export type Principal = UserPrincipal | KeyPrincipal;

export function isResponse(value: Principal | Site | Response): value is Response {
  return value instanceof Response;
}

function toBytes(value: unknown): Uint8Array | null {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (Array.isArray(value)) return Uint8Array.from(value as number[]);
  return null;
}

export function mapSite(row: Site & { digest_webhook?: string | null }): Site {
  const { digest_webhook: webhook, ...rest } = row;
  return {
    ...rest,
    digest_webhook_set: Boolean(webhook),
    honor_dnt: Boolean(row.honor_dnt),
    ingest_paused: Boolean(row.ingest_paused),
    digest_enabled: Boolean(row.digest_enabled),
    sessions_enabled: Boolean(row.sessions_enabled),
    upgrade_direct: Boolean(row.upgrade_direct),
    consent_mode: Boolean(row.consent_mode),
  };
}

/** Shortest SERVICE_KEY the Worker accepts. A shorter or unset secret turns the header off. */
export const SERVICE_KEY_MIN_LENGTH = 32;

/** User id recorded for requests made with the service key. */
export const SERVICE_USER_ID = 'service';

/** Account keys act as owner under the user id `account:<key_id>`. */
export const ACCOUNT_KEY_PREFIX = 'account:';

/** True for the service key and for account keys: a machine, not a person signed in. */
export function isMachinePrincipal(principal: Principal): boolean {
  return principal.kind === 'user' && (principal.userId === SERVICE_USER_ID || principal.userId.startsWith(ACCOUNT_KEY_PREFIX));
}

/** Looks a presented account key up by the hash of its secret. Returns its id, or null. */
async function accountKeyId(env: Env, presented: string): Promise<string | null> {
  const match = presented.match(/^wsa_([A-Za-z0-9_-]{8,64})$/);
  if (!match) return null;
  const row = await env.CORE.prepare('SELECT key_id, last_used_day FROM account_keys WHERE key_hash = ? AND revoked_at IS NULL')
    .bind(await sha256(presented)).first<{ key_id: string; last_used_day: string | null }>();
  if (!row) return null;
  const day = new Date().toISOString().slice(0, 10);
  // One write per key per day, so polling with a key does not queue writes in D1.
  if (row.last_used_day !== day) {
    await env.CORE.prepare('UPDATE account_keys SET last_used_day = ? WHERE key_id = ?').bind(day, row.key_id).run();
  }
  return row.key_id;
}

export async function requirePrincipal(request: Request, env: Env): Promise<Principal | Response> {
  const service = request.headers.get('x-ws-service');
  if (service !== null) {
    const now = Math.floor(Date.now() / 1000);
    if (await serviceKeyMatches(env, service)) return { kind: 'user', userId: SERVICE_USER_ID, role: 'owner', authTime: now };
    const keyId = await accountKeyId(env, service);
    if (keyId) return { kind: 'user', userId: `${ACCOUNT_KEY_PREFIX}${keyId}`, role: 'owner', authTime: now };
    return errorResponse('invalid_key', 'Invalid API key', 401);
  }
  const presented = request.headers.get('x-ws-key');
  if (presented) {
    const key = await authenticateKey(request, env, presented);
    if (!key) return errorResponse('invalid_key', 'Invalid API key', 401);
    return key;
  }
  const user = await authenticate(request, env);
  if (!user) return errorResponse('unauthorized', 'Login required', 401);
  return { kind: 'user', userId: user.userId, role: user.role, authTime: user.authTime };
}

/**
 * Server-to-server owner access (x-ws-service). Off unless the SERVICE_KEY secret is set
 * and at least SERVICE_KEY_MIN_LENGTH characters long. Compares sha256 digests in constant time.
 */
async function serviceKeyMatches(env: Env, presented: string): Promise<boolean> {
  const expected = env.SERVICE_KEY;
  if (!expected || expected.length < SERVICE_KEY_MIN_LENGTH || !presented) return false;
  return timingSafeEqual(await sha256(presented), await sha256(expected));
}

async function authenticateKey(request: Request, env: Env, presented: string): Promise<KeyPrincipal | null> {
  const match = presented.match(/^wsk_(s_[0-9a-hjkmnp-z]{16})_(.+)$/);
  if (!match || !isValidSiteId(match[1]!)) return null;
  const siteId = match[1]!;
  const secret = match[2]!;
  const site = await env.CORE.prepare('SELECT sid FROM sites WHERE site_id = ?').bind(siteId).first<{ sid: number }>();
  if (!site) return null;

  const rows = await env.CORE.prepare(
    "SELECT key_id, key_hash, scopes, allowed_origins FROM api_keys WHERE sid = ? AND kind = 'read' AND revoked_at IS NULL"
  ).bind(site.sid).all<{
    key_id: string;
    key_hash: unknown;
    scopes: string;
    allowed_origins: string;
  }>();

  const digest = await sha256(secret);
  const row = rows.results.find((candidate) => {
    const stored = toBytes(candidate.key_hash);
    return stored ? timingSafeEqual(digest, stored) : false;
  });
  if (!row) return null;

  // Empty allow-list = any origin (key is the secret). Non-empty = browser Origin must match.
  const origins = JSON.parse(row.allowed_origins || '[]') as string[];
  const origin = request.headers.get('origin');
  if (origins.length > 0 && origin && !origins.includes(origin)) return null;

  const today = new Date().toISOString().slice(0, 10);
  await env.CORE.prepare(
    'UPDATE api_keys SET last_used_day = ? WHERE key_id = ? AND (last_used_day IS NULL OR last_used_day != ?)'
  ).bind(today, row.key_id, today).run();

  return {
    kind: 'key',
    sid: site.sid,
    siteId,
    scopes: JSON.parse(row.scopes || '[]') as string[],
  };
}

export function assertCsrf(request: Request, principal: Principal): Response | null {
  if (principal.kind !== 'user') return null;
  if (request.method === 'GET' || request.method === 'HEAD' || request.method === 'OPTIONS') return null;
  if (request.headers.get('x-ws-csrf') !== '1') {
    return errorResponse('csrf', 'Missing X-WS-CSRF header', 403);
  }
  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin) {
    return errorResponse('csrf', 'Origin mismatch', 403);
  }
  return null;
}

/** A share key reads the headline reports only. Read keys and sessions are not limited here. */
const SHARE_PATHS = /^\/api\/v1\/sites\/[^/]+\/(summary|timeseries|sources)$/;

export function assertScope(request: Request, principal: Principal): Response | null {
  if (principal.kind !== 'key' || principal.scopes.includes('read')) return null;
  if (principal.scopes.includes('share') && request.method === 'GET'
    && SHARE_PATHS.test(new URL(request.url).pathname)) return null;
  return errorResponse('forbidden', 'This key cannot read this report', 403);
}

export function assertOwner(principal: Principal): Response | null {
  if (principal.kind !== 'user' || principal.role !== 'owner') {
    return errorResponse('forbidden', 'Owner required', 403);
  }
  return null;
}

export async function loadSite(env: Env, principal: Principal, siteRef: string): Promise<Site | Response> {
  const opened = await loadSiteAs(env, principal, siteRef);
  return opened instanceof Response ? opened : opened.site;
}

/**
 * Loads a site and the principal as it applies to that site. A member whose role on this site
 * is owner gets owner rights here, whatever their account-wide role is.
 */
export async function loadSiteAs(env: Env, principal: Principal, siteRef: string): Promise<{ site: Site; principal: Principal } | Response> {
  const row = await env.CORE.prepare(
    'SELECT * FROM sites WHERE site_id = ? OR (slug IS NOT NULL AND slug = ?)'
  ).bind(siteRef, siteRef).first<Site>();
  if (!row) return errorResponse('not_found', 'Site not found', 404);
  const site = mapSite(row);
  if (principal.kind === 'key') {
    if (principal.sid !== site.sid) return errorResponse('forbidden', 'Key is for another site', 403);
    return { site, principal };
  }
  if (principal.role === 'owner') return { site, principal };
  const member = await env.CORE.prepare(
    'SELECT role FROM site_members WHERE sid = ? AND user_id = ?'
  ).bind(site.sid, principal.userId).first<{ role: string }>();
  if (!member) return errorResponse('forbidden', 'No access to this site', 403);
  if (member.role === 'owner') return { site, principal: { ...principal, role: 'owner', siteOwner: true } };
  return { site, principal };
}

export function cookieName(): string {
  return sessionCookieName();
}
