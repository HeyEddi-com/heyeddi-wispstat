/**
 * /api/v1 goal routes.
 */

import type { Hono } from 'hono';
import type { Env } from '../lib/types';
import { errorResponse } from '../lib/utils';
import { assertOwner } from './access';
import { envelope, sources } from './queries';
import { json, openSite, rangeFor } from './route-kit';

export function registerGoalRoutes(app: Hono<{ Bindings: Env }>): void {
  app.get('/api/v1/sites/:site/goals', async (c) => {
    const opened = await openSite(c.req.raw, c.env, c.req.param('site'));
    if (opened instanceof Response) return opened;
    const rows = await c.env.CORE.prepare(
      'SELECT goal_id, name, kind, match_type, pattern, active, created_at FROM goals WHERE sid = ? ORDER BY name'
    ).bind(opened.site.sid).all();
    return json(c.req.raw, opened.principal, { data: rows.results });
  });

  app.post('/api/v1/sites/:site/goals', async (c) => {
    const opened = await openSite(c.req.raw, c.env, c.req.param('site'));
    if (opened instanceof Response) return opened;
    const denied = assertOwner(opened.principal);
    if (denied) return denied;
    const body = await c.req.json<{ name?: string; kind?: string; match_type?: string; pattern?: string }>();
    if (typeof body.name !== 'string' || typeof body.pattern !== 'string' || !body.name.trim() || !body.pattern.trim()) {
      return errorResponse('invalid_goal', 'Name and pattern are required', 400);
    }
    if (body.name.length > 100 || body.pattern.length > 200) return errorResponse('invalid_goal', 'Name or pattern is too long', 400);
    if (body.kind !== 'event' && body.kind !== 'path') return errorResponse('invalid_goal', 'Kind must be event or path', 400);
    if (body.match_type !== 'exact' && body.match_type !== 'prefix') return errorResponse('invalid_goal', 'Match must be exact or prefix', 400);
    const now = Math.floor(Date.now() / 1000);
    const result = await c.env.CORE.prepare(`
      INSERT INTO goals (sid, name, kind, match_type, pattern, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).bind(opened.site.sid, body.name, body.kind, body.match_type, body.pattern, now).run();
    return json(c.req.raw, opened.principal, { goal_id: result.meta.last_row_id }, 201);
  });

  app.patch('/api/v1/sites/:site/goals/:id', async (c) => {
    const opened = await openSite(c.req.raw, c.env, c.req.param('site'));
    if (opened instanceof Response) return opened;
    const denied = assertOwner(opened.principal);
    if (denied) return denied;
    const body = await c.req.json<{ name?: unknown; active?: unknown; pattern?: unknown }>();
    const text = (value: unknown, max: number) => value === undefined ? true : typeof value === 'string' && value.trim().length > 0 && value.length <= max;
    if (!text(body.name, 100) || !text(body.pattern, 200) || (body.active !== undefined && typeof body.active !== 'boolean')) {
      return errorResponse('invalid_goal', 'Name, pattern and active must be a non-empty string (name up to 100, pattern up to 200) and a boolean', 400);
    }
    await c.env.CORE.prepare(`
      UPDATE goals SET
        name = COALESCE(?, name),
        pattern = COALESCE(?, pattern),
        active = COALESCE(?, active)
      WHERE goal_id = ? AND sid = ?
    `).bind(
      (body.name as string | undefined) ?? null,
      (body.pattern as string | undefined) ?? null,
      typeof body.active === 'boolean' ? (body.active ? 1 : 0) : null,
      Number(c.req.param('id')),
      opened.site.sid
    ).run();
    return json(c.req.raw, opened.principal, { updated: true });
  });

  app.delete('/api/v1/sites/:site/goals/:id', async (c) => {
    const opened = await openSite(c.req.raw, c.env, c.req.param('site'));
    if (opened instanceof Response) return opened;
    const denied = assertOwner(opened.principal);
    if (denied) return denied;
    await c.env.CORE.prepare('DELETE FROM goals WHERE goal_id = ? AND sid = ?')
      .bind(Number(c.req.param('id')), opened.site.sid).run();
    return json(c.req.raw, opened.principal, { deleted: true });
  });

  app.get('/api/v1/sites/:site/goals/:id/conversions', async (c) => {
    const opened = await openSite(c.req.raw, c.env, c.req.param('site'));
    if (opened instanceof Response) return opened;
    const range = rangeFor(c.req.raw, opened.site);
    if (range instanceof Response) return range;
    const level = new URL(c.req.url).searchParams.get('by') || 'channel';
    const data = await sources(c.env, opened.site, range, level === 'campaign' ? 'campaign' : level === 'source' ? 'source' : 'channel', Number(c.req.param('id')));
    if (data instanceof Response) return data;
    return json(c.req.raw, opened.principal, envelope(opened.site, range, data, null, 60), 200, 60);
  });
}
