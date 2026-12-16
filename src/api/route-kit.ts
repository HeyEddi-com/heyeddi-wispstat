/**
 * Shared helpers for the /api/v1 route files.
 */

import type { Env, Site } from '../lib/types';
import { assertCsrf, assertScope, isResponse, loadSiteAs, requirePrincipal, type Principal } from './access';
import { resolveRange, type Range } from './queries';

export function json(request: Request, principal: Principal, body: unknown, status = 200, _ttl?: number): Response {
  // Never cache authenticated JSON — browser private max-age made logout look like a no-op on refresh.
  const headers: Record<string, string> = {
    Vary: 'Origin, Cookie, Authorization, X-WS-Key, X-WS-Service',
    'Cache-Control': 'private, no-store',
  };
  const origin = request.headers.get('origin');
  if (origin && (principal.kind === 'key' || origin === new URL(request.url).origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
  }
  return Response.json(body, { status, headers });
}

export async function open(request: Request, env: Env): Promise<{ principal: Principal } | Response> {
  const principal = await requirePrincipal(request, env);
  if (isResponse(principal)) return principal;
  const csrf = assertCsrf(request, principal);
  if (csrf) return csrf;
  const scope = assertScope(request, principal);
  if (scope) return scope;
  return { principal };
}

export async function openSite(request: Request, env: Env, siteRef: string): Promise<{ principal: Principal; site: Site } | Response> {
  const opened = await open(request, env);
  if (opened instanceof Response) return opened;
  const scoped = await loadSiteAs(env, opened.principal, siteRef);
  return scoped;
}

export function rangeFor(request: Request, site: Site): Range | Response {
  return resolveRange(new URL(request.url), site.tz);
}
