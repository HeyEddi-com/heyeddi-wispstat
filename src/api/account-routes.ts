/**
 * /api/v1/account/keys: owner-level keys for scripts and other servers.
 * An account key is sent in the x-ws-service header and can do what an owner can:
 * create sites, read every site, and make read or share keys (a share key is the link for an iframe).
 * Only a person signed in as owner can make or revoke one. A key cannot make keys.
 */

import type { Hono } from 'hono';
import type { Env } from '../lib/types';
import { errorResponse, generateToken, sha256 } from '../lib/utils';
import { assertOwner, isMachinePrincipal } from './access';
import { json, open } from './route-kit';

const MAX_ACTIVE_KEYS = 20;

export function registerAccountRoutes(app: Hono<{ Bindings: Env }>): void {
  async function openOwner(request: Request, env: Env) {
    const opened = await open(request, env);
    if (opened instanceof Response) return opened;
    const denied = assertOwner(opened.principal);
    if (denied) return denied;
    if (isMachinePrincipal(opened.principal)) {
      return errorResponse('forbidden', 'Keys are made by a person signed in as owner', 403);
    }
    return opened;
  }

  app.get('/api/v1/account/keys', async (c) => {
    const opened = await openOwner(c.req.raw, c.env);
    if (opened instanceof Response) return opened;
    const rows = await c.env.CORE.prepare(
      'SELECT key_id, label, created_at, last_used_day, revoked_at FROM account_keys ORDER BY created_at DESC'
    ).all();
    return json(c.req.raw, opened.principal, { data: rows.results });
  });

  app.post('/api/v1/account/keys', async (c) => {
    const opened = await openOwner(c.req.raw, c.env);
    if (opened instanceof Response) return opened;
    const body = ((await c.req.json().catch(() => null)) ?? {}) as { label?: unknown };
    if (body.label !== undefined && (typeof body.label !== 'string' || body.label.length > 100)) {
      return errorResponse('invalid_label', 'label must be text up to 100 characters', 400);
    }
    const active = await c.env.CORE.prepare('SELECT COUNT(*) AS n FROM account_keys WHERE revoked_at IS NULL').first<{ n: number }>();
    if ((active?.n || 0) >= MAX_ACTIVE_KEYS) {
      return errorResponse('too_many_keys', `At most ${MAX_ACTIVE_KEYS} active keys. Revoke one first.`, 409);
    }
    const key = `wsa_${generateToken(30)}`;
    const keyId = generateToken(9);
    await c.env.CORE.prepare(
      'INSERT INTO account_keys (key_id, label, key_hash, created_by, created_at) VALUES (?, ?, ?, ?, ?)'
    ).bind(keyId, (body.label as string | undefined)?.trim() || null, await sha256(key), opened.principal.kind === 'user' ? opened.principal.userId : null, Math.floor(Date.now() / 1000)).run();
    return json(c.req.raw, opened.principal, { key_id: keyId, key }, 201);
  });

  app.delete('/api/v1/account/keys/:id', async (c) => {
    const opened = await openOwner(c.req.raw, c.env);
    if (opened instanceof Response) return opened;
    const result = await c.env.CORE.prepare('UPDATE account_keys SET revoked_at = ? WHERE key_id = ? AND revoked_at IS NULL')
      .bind(Math.floor(Date.now() / 1000), c.req.param('id')).run();
    if (!result.meta.changes) return errorResponse('not_found', 'No active key with that id', 404);
    return json(c.req.raw, opened.principal, { revoked: true });
  });
}
