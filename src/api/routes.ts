/**
 * /api/v1 read and admin routes.
 */

import { parseSegment, segmentBreakdown, segmentSources, segmentSummary, segmentTimeseries } from './segment';
import type { Hono } from 'hono';
import type { Env, Site } from '../lib/types';
import { getConfig } from '../../wispstat.config';
import {
  errorResponse,
  generateSiteId,
  generateToken,
  sha256,
} from '../lib/utils';
import {
  assertCsrf,
  assertScope,
  assertOwner,
  isResponse,
  loadSiteAs,
  mapSite,
  requirePrincipal,
  type Principal,
} from './access';
import {
  breakdown,
  budget,
  envelope,
  exportRows,
  live,
  overview,
  resolveRange,
  siteSummary,
  sources,
  timeseries,
  toCsv,
  type Range,
} from './queries';
import { hostMatchesAnyDomain, resolveSiteDomain } from '../lib/domains';
import { listVisits, parseVisitFilters, visitSpan, visitTimeline } from './visits';
import { landing, movers } from './movers';
import { isHttpsUrl } from '../lib/utils';
import { deleteSite } from './delete-site';
import { createInvite, removePendingUser } from '../auth/invite';
import { anomalies } from './anomaly';
import { scrollAttention } from './attention';
import { heatmapForRange, parseHeatQuery } from './heatmap';
import { deleteFunnel, funnelReports, fxTable, listFunnels, retentionReport, saveFunnel } from './insights';
import { properties, utmArgs, utmLinksWithTraffic } from './utm';

type App = Hono<{ Bindings: Env }>;

function json(request: Request, principal: Principal, body: unknown, status = 200, _ttl?: number): Response {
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

async function open(request: Request, env: Env): Promise<{ principal: Principal } | Response> {
  const principal = await requirePrincipal(request, env);
  if (isResponse(principal)) return principal;
  const csrf = assertCsrf(request, principal);
  if (csrf) return csrf;
  const scope = assertScope(request, principal);
  if (scope) return scope;
  return { principal };
}

async function openSite(request: Request, env: Env, siteRef: string): Promise<{ principal: Principal; site: Site } | Response> {
  const opened = await open(request, env);
  if (opened instanceof Response) return opened;
  const scoped = await loadSiteAs(env, opened.principal, siteRef);
  return scoped;
}

function rangeFor(request: Request, site: Site): Range | Response {
  return resolveRange(new URL(request.url), site.tz);
}

function validTz(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

function hostOf(value: string): string | null {
  try {
    return new URL(value).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/** Normalises a list of origins, or returns null when any entry is not an http(s) origin. */
function cleanOrigins(value: unknown): string[] | null {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > 20) return null;
  const out: string[] = [];
  for (const entry of value) {
    if (typeof entry !== 'string') return null;
    try {
      const url = new URL(entry);
      if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
      out.push(url.origin);
    } catch {
      return null;
    }
  }
  return out;
}

export function registerApi(app: App): void {
  app.options('/api/v1/*', (c) => {
    const origin = c.req.header('origin') || '';
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Headers': 'Authorization, X-WS-Key, X-WS-CSRF, Content-Type',
        'Access-Control-Allow-Methods': 'GET, POST, PATCH, PUT, DELETE, OPTIONS',
        'Access-Control-Max-Age': '86400',
        Vary: 'Origin',
      },
    });
  });

  app.get('/api/v1/budget', async (c) => {
    const opened = await open(c.req.raw, c.env);
    if (opened instanceof Response) return opened;
    return json(c.req.raw, opened.principal, await budget(c.env), 200, 60);
  });

  app.get('/api/v1/sites', async (c) => {
    const opened = await open(c.req.raw, c.env);
    if (opened instanceof Response) return opened;
    if (opened.principal.kind === 'key') {
      return errorResponse('forbidden', 'API keys cannot list sites', 403);
    }
    const rows = opened.principal.role === 'owner'
      ? await c.env.CORE.prepare('SELECT * FROM sites ORDER BY name').all<Site>()
      : await c.env.CORE.prepare(`
          SELECT s.* FROM sites s
          JOIN site_members m ON m.sid = s.sid
          WHERE m.user_id = ? ORDER BY s.name
        `).bind(opened.principal.userId).all<Site>();
    const sites = rows.results.map(mapSite);
    return json(c.req.raw, opened.principal, {
      data: sites.map((site) => ({
        site_id: site.site_id,
        slug: site.slug,
        name: site.name,
        tz: site.tz,
        currency: site.currency,
        domains: JSON.parse(site.domains || '[]'),
        honor_dnt: site.honor_dnt,
        ingest_paused: site.ingest_paused,
        digest_enabled: site.digest_enabled,
        digest_webhook_set: Boolean(site.digest_webhook_set),
        reporting_currency: site.reporting_currency || site.currency,
        sessions_enabled: site.sessions_enabled,
        upgrade_direct: site.upgrade_direct,
        consent_mode: site.consent_mode,
      })),
    });
  });

  app.get('/api/v1/overview', async (c) => {
    const opened = await open(c.req.raw, c.env);
    if (opened instanceof Response) return opened;
    if (opened.principal.kind === 'key') return errorResponse('forbidden', 'API keys are site-scoped', 403);
    const rows = opened.principal.role === 'owner'
      ? await c.env.CORE.prepare('SELECT * FROM sites ORDER BY name').all<Site>()
      : await c.env.CORE.prepare(`
          SELECT s.* FROM sites s JOIN site_members m ON m.sid = s.sid WHERE m.user_id = ?
        `).bind(opened.principal.userId).all<Site>();
    const sites = rows.results.map(mapSite);
    const tz = sites[0]?.tz || getConfig(c.env).defaultTz;
    const range = resolveRange(new URL(c.req.url), tz);
    if (range instanceof Response) return range;
    return json(c.req.raw, opened.principal, {
      from: range.from,
      to: range.to,
      generated_at: Math.floor(Date.now() / 1000),
      data: await overview(c.env, sites, range),
    }, 200, 60);
  });

  app.post('/api/v1/sites', async (c) => {
    const opened = await open(c.req.raw, c.env);
    if (opened instanceof Response) return opened;
    const denied = assertOwner(opened.principal);
    if (denied) return denied;
    const body = await c.req.json<{ name?: string; slug?: string; domain?: string; domains?: string[]; tz?: string; currency?: string }>();
    if (!body.name || body.name.length > 80) return errorResponse('invalid_name', 'Name is required', 400);
    const domain = resolveSiteDomain(body);
    if (!domain) {
      return errorResponse('invalid_domain', 'Enter one valid domain (e.g. example.com or app.example.com)', 400);
    }
    if (body.slug && !/^[a-z0-9-]{2,40}$/.test(body.slug)) return errorResponse('invalid_slug', 'Invalid slug', 400);
    const tz = body.tz || getConfig(c.env).defaultTz;
    if (!validTz(tz)) return errorResponse('invalid_tz', 'Unknown timezone', 400);
    const currency = (body.currency || 'USD').toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) return errorResponse('invalid_currency', 'Currency must be a 3-letter code', 400);
    const siteId = generateSiteId();
    const now = Math.floor(Date.now() / 1000);
    await c.env.CORE.prepare(`
      INSERT INTO sites (site_id, slug, name, domains, tz, currency, sessions_enabled, created_at)
      VALUES (?, ?, ?, ?, ?, ?, 1, ?)
    `).bind(siteId, body.slug || null, body.name, JSON.stringify([domain]), tz, currency, now).run();
    const origin = new URL(c.req.url).origin;
    return json(c.req.raw, opened.principal, {
      site_id: siteId,
      snippet: `<script defer src="${origin}/ws.js" data-site="${siteId}"></script>`,
    }, 201);
  });

  app.patch('/api/v1/sites/:site', async (c) => {
    const opened = await openSite(c.req.raw, c.env, c.req.param('site'));
    if (opened instanceof Response) return opened;
    const denied = assertOwner(opened.principal);
    if (denied) return denied;
    const body = await c.req.json<Record<string, unknown>>();
    const site = opened.site;
    const name = typeof body.name === 'string' ? body.name : site.name;
    const slug = body.slug === null ? null : typeof body.slug === 'string' ? body.slug : site.slug;
    if (slug && !/^[a-z0-9-]{2,40}$/.test(slug)) return errorResponse('invalid_slug', 'Invalid slug', 400);
    const tz = typeof body.tz === 'string' ? body.tz : site.tz;
    if (!validTz(tz)) return errorResponse('invalid_tz', 'Unknown timezone', 400);
    const currency = typeof body.currency === 'string' ? body.currency.toUpperCase() : site.currency;
    if (!/^[A-Z]{3}$/.test(currency)) return errorResponse('invalid_currency', 'Invalid currency', 400);
    let domains = JSON.parse(site.domains || '[]') as string[];
    if (typeof body.domain === 'string' || Array.isArray(body.domains)) {
      const domain = resolveSiteDomain({
        domain: body.domain,
        domains: body.domains,
      });
      if (!domain) {
        return errorResponse('invalid_domain', 'Enter one valid domain (e.g. example.com or app.example.com)', 400);
      }
      domains = [domain];
    }
    if (domains.length === 0) return errorResponse('invalid_domain', 'Domain is required', 400);
    const flag = (
      key: 'honor_dnt' | 'ingest_paused' | 'digest_enabled' | 'sessions_enabled' | 'upgrade_direct' | 'consent_mode',
      current: boolean
    ) => typeof body[key] === 'boolean' ? (body[key] ? 1 : 0) : (current ? 1 : 0);
    const reporting = typeof body.reporting_currency === 'string'
      ? body.reporting_currency.toUpperCase()
      : (site.reporting_currency || currency);
    if (!/^[A-Z]{3}$/.test(reporting)) return errorResponse('invalid_currency', 'Invalid reporting currency', 400);
    let webhook: string | null | undefined;
    if (typeof body.digest_webhook === 'string') {
      const value = body.digest_webhook.trim();
      if (value === '') webhook = null;
      else if (value.length > 500 || !isHttpsUrl(value)) return errorResponse('invalid_webhook', 'The digest webhook must be an https URL', 400);
      else webhook = value;
    }
    if (webhook !== undefined) await c.env.CORE.prepare('UPDATE sites SET digest_webhook = ? WHERE sid = ?').bind(webhook, site.sid).run();
    await c.env.CORE.prepare(`
      UPDATE sites SET name = ?, slug = ?, domains = ?, tz = ?, currency = ?, reporting_currency = ?,
        honor_dnt = ?, ingest_paused = ?, digest_enabled = ?, sessions_enabled = ?, upgrade_direct = ?, consent_mode = ?
      WHERE sid = ?
    `).bind(
      name, slug, JSON.stringify(domains), tz, currency, reporting,
      flag('honor_dnt', site.honor_dnt),
      flag('ingest_paused', site.ingest_paused),
      flag('digest_enabled', site.digest_enabled),
      flag('sessions_enabled', site.sessions_enabled),
      flag('upgrade_direct', site.upgrade_direct),
      flag('consent_mode', site.consent_mode),
      site.sid
    ).run();
    return json(c.req.raw, opened.principal, { updated: true });
  });

  app.delete('/api/v1/sites/:site', async (c) => {
    const opened = await openSite(c.req.raw, c.env, c.req.param('site'));
    if (opened instanceof Response) return opened;
    const denied = assertOwner(opened.principal);
    if (denied) return denied;
    if (opened.principal.kind !== 'user' || opened.principal.siteOwner) return errorResponse('forbidden', 'Only an account owner can delete a site', 403);
    const body = (await c.req.json<{ confirm?: unknown }>().catch(() => null)) ?? {};
    const domains = JSON.parse(opened.site.domains || '[]') as string[];
    const confirm = typeof body.confirm === 'string' ? body.confirm.trim().toLowerCase() : '';
    if (!confirm || !domains.map((d) => d.toLowerCase()).includes(confirm)) {
      return errorResponse('confirm_required', 'Send the site domain as "confirm" to delete this site', 400);
    }
    await deleteSite(c.env, opened.site.sid);
    return json(c.req.raw, opened.principal, { deleted: true });
  });

  app.get('/api/v1/sites/:site/props', async (c) => {
    const opened = await openSite(c.req.raw, c.env, c.req.param('site'));
    if (opened instanceof Response) return opened;
    const rows = await c.env.CORE.prepare(
      'SELECT slot, key, allowed_json FROM prop_defs WHERE sid = ? ORDER BY slot'
    ).bind(opened.site.sid).all<{ slot: number; key: string; allowed_json: string }>();
    return json(c.req.raw, opened.principal, {
      data: rows.results.map((row) => ({
        slot: row.slot,
        key: row.key,
        allowed: JSON.parse(row.allowed_json) as string[],
      })),
    });
  });

  app.put('/api/v1/sites/:site/props', async (c) => {
    const opened = await openSite(c.req.raw, c.env, c.req.param('site'));
    if (opened instanceof Response) return opened;
    const denied = assertOwner(opened.principal);
    if (denied) return denied;
    const body = await c.req.json<{ defs?: Array<{ key: string; allowed: string[] }> }>();
    const defs = body.defs || [];
    if (defs.length > 3) return errorResponse('too_many_props', 'At most 3 property keys', 400);
    const keyRe = /^[a-z0-9_-]{1,24}$/;
    for (const def of defs) {
      if (!keyRe.test(def.key)) return errorResponse('invalid_prop_key', 'Invalid property key', 400);
      if (!Array.isArray(def.allowed) || def.allowed.length === 0 || def.allowed.length > 20) {
        return errorResponse('invalid_prop_values', 'Each key needs 1–20 allowed values', 400);
      }
      if (!def.allowed.every((v) => keyRe.test(v))) {
        return errorResponse('invalid_prop_values', 'Invalid allowed value', 400);
      }
    }
    await c.env.CORE.prepare('DELETE FROM prop_defs WHERE sid = ?').bind(opened.site.sid).run();
    for (let i = 0; i < defs.length; i += 1) {
      const def = defs[i]!;
      await c.env.CORE.prepare(
        'INSERT INTO prop_defs (sid, slot, key, allowed_json) VALUES (?, ?, ?, ?)'
      ).bind(opened.site.sid, i + 1, def.key, JSON.stringify(def.allowed)).run();
    }
    return json(c.req.raw, opened.principal, { updated: true });
  });

  app.get('/api/v1/sites/:site/summary', async (c) => {
    const opened = await openSite(c.req.raw, c.env, c.req.param('site'));
    if (opened instanceof Response) return opened;
    const range = rangeFor(c.req.raw, opened.site);
    if (range instanceof Response) return range;
    const seg = parseSegment(new URL(c.req.url));
    if (seg instanceof Response) return seg;
    if (seg) {
      const { filter, ...data } = await segmentSummary(c.env, opened.site, range, seg);
      return json(c.req.raw, opened.principal, { ...envelope(opened.site, range, data, null, 60), filter }, 200, 60);
    }
    const data = await siteSummary(c.env, opened.site, range);
    return json(c.req.raw, opened.principal, envelope(opened.site, range, data, null, 60), 200, 60);
  });

  app.get('/api/v1/sites/:site/movers', async (c) => {
    const opened = await openSite(c.req.raw, c.env, c.req.param('site'));
    if (opened instanceof Response) return opened;
    const range = rangeFor(c.req.raw, opened.site);
    if (range instanceof Response) return range;
    return json(c.req.raw, opened.principal, envelope(opened.site, range, await movers(c.env, opened.site, range), null, 60), 200, 60);
  });

  app.get('/api/v1/sites/:site/landing', async (c) => {
    const opened = await openSite(c.req.raw, c.env, c.req.param('site'));
    if (opened instanceof Response) return opened;
    const range = rangeFor(c.req.raw, opened.site);
    if (range instanceof Response) return range;
    return json(c.req.raw, opened.principal, envelope(opened.site, range, await landing(c.env, opened.site, range), null, 60), 200, 60);
  });

  app.get('/api/v1/sites/:site/anomalies', async (c) => {
    const opened = await openSite(c.req.raw, c.env, c.req.param('site'));
    if (opened instanceof Response) return opened;
    const range = rangeFor(c.req.raw, opened.site);
    if (range instanceof Response) return range;
    return json(c.req.raw, opened.principal, envelope(opened.site, range, await anomalies(c.env, opened.site, range), null, 60), 200, 60);
  });

  app.get('/api/v1/sites/:site/attention', async (c) => {
    const opened = await openSite(c.req.raw, c.env, c.req.param('site'));
    if (opened instanceof Response) return opened;
    const range = rangeFor(c.req.raw, opened.site);
    if (range instanceof Response) return range;
    return json(c.req.raw, opened.principal, envelope(opened.site, range, await scrollAttention(c.env, opened.site, range), null, 60), 200, 60);
  });

  app.get('/api/v1/sites/:site/timeseries', async (c) => {
    const opened = await openSite(c.req.raw, c.env, c.req.param('site'));
    if (opened instanceof Response) return opened;
    const range = rangeFor(c.req.raw, opened.site);
    if (range instanceof Response) return range;
    const url = new URL(c.req.url);
    const seg = parseSegment(url);
    if (seg instanceof Response) return seg;
    if (seg) {
      const metric = url.searchParams.get('metric') || 'pv';
      const grain = url.searchParams.get('grain') || 'day';
      if (!['pv', 'visitors', 'events', 'revenue'].includes(metric)) return errorResponse('invalid_metric', 'Unknown metric', 400);
      if (!['hour', 'day', 'week', 'month'].includes(grain)) return errorResponse('invalid_grain', 'Unknown grain', 400);
      const { points, filter } = await segmentTimeseries(c.env, opened.site, range, seg, metric, grain);
      return json(c.req.raw, opened.principal, { ...envelope(opened.site, range, points, grain === 'hour' ? 'day' : grain, 60), filter }, 200, 60);
    }
    const data = await timeseries(
      c.env,
      opened.site,
      range,
      url.searchParams.get('metric') || 'pv',
      url.searchParams.get('grain') || 'day'
    );
    if (data instanceof Response) return data;
    return json(c.req.raw, opened.principal, envelope(opened.site, range, data, url.searchParams.get('grain') || 'day', 60), 200, 60);
  });

  app.get('/api/v1/sites/:site/breakdown', async (c) => {
    const opened = await openSite(c.req.raw, c.env, c.req.param('site'));
    if (opened instanceof Response) return opened;
    const range = rangeFor(c.req.raw, opened.site);
    if (range instanceof Response) return range;
    const url = new URL(c.req.url);
    const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit') || '20')));
    const seg = parseSegment(url);
    if (seg instanceof Response) return seg;
    if (seg) {
      const out = await segmentBreakdown(c.env, opened.site, range, seg, url.searchParams.get('dim') || 'path', limit);
      if (out instanceof Response) return out;
      return json(c.req.raw, opened.principal, { ...envelope(opened.site, range, out.rows, null, 60), filter: out.filter }, 200, 60);
    }
    const data = await breakdown(c.env, opened.site, range, url.searchParams.get('dim') || 'path', limit);
    if (data instanceof Response) return data;
    return json(c.req.raw, opened.principal, envelope(opened.site, range, data, null, 60), 200, 60);
  });

  app.get('/api/v1/sites/:site/sources', async (c) => {
    const opened = await openSite(c.req.raw, c.env, c.req.param('site'));
    if (opened instanceof Response) return opened;
    const range = rangeFor(c.req.raw, opened.site);
    if (range instanceof Response) return range;
    const url = new URL(c.req.url);
    const goal = url.searchParams.get('goal');
    const seg = parseSegment(url);
    if (seg instanceof Response) return seg;
    if (seg) {
      const out = await segmentSources(c.env, opened.site, range, seg, url.searchParams.get('level') || 'channel');
      if (out instanceof Response) return out;
      return json(c.req.raw, opened.principal, { ...envelope(opened.site, range, out.rows, null, 60), filter: out.filter }, 200, 60);
    }
    const data = await sources(c.env, opened.site, range, url.searchParams.get('level') || 'channel', goal ? Number(goal) : null);
    if (data instanceof Response) return data;
    return json(c.req.raw, opened.principal, envelope(opened.site, range, data, null, 60), 200, 60);
  });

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

  app.get('/api/v1/sites/:site/live', async (c) => {
    const opened = await openSite(c.req.raw, c.env, c.req.param('site'));
    if (opened instanceof Response) return opened;
    const data = await live(c.env, opened.site);
    const today = new Date().toISOString().slice(0, 10);
    return json(c.req.raw, opened.principal, envelope(opened.site, { from: today, to: today }, data, null, 15), 200, 15);
  });

  app.get('/api/v1/sites/:site/export', async (c) => {
    const opened = await openSite(c.req.raw, c.env, c.req.param('site'));
    if (opened instanceof Response) return opened;
    if (opened.principal.kind !== 'user') return errorResponse('forbidden', 'Export requires a user session', 403);
    const range = rangeFor(c.req.raw, opened.site);
    if (range instanceof Response) return range;
    const url = new URL(c.req.url);
    const rows = await exportRows(c.env, opened.site, range, url.searchParams.get('dataset') || 'daily');
    if (rows instanceof Response) return rows;
    const format = url.searchParams.get('format') || 'json';
    if (format === 'csv') {
      return new Response(toCsv(rows as Array<Record<string, unknown>>), {
        headers: {
          'content-type': 'text/csv; charset=utf-8',
          'content-disposition': 'attachment; filename="wispstat.csv"',
          'cache-control': 'private, no-store',
        },
      });
    }
    if (format !== 'json') return errorResponse('invalid_format', 'format must be csv or json', 400);
    return json(c.req.raw, opened.principal, envelope(opened.site, range, rows, null, 0));
  });

  app.post('/api/v1/sites/:site/api-keys', async (c) => {
    const opened = await openSite(c.req.raw, c.env, c.req.param('site'));
    if (opened instanceof Response) return opened;
    const denied = assertOwner(opened.principal);
    if (denied) return denied;
    const body = await c.req.json<{ label?: string; kind?: string; allowed_origins?: unknown }>();
    const origins = cleanOrigins(body.allowed_origins);
    if (!origins) return errorResponse('invalid_origins', 'allowed_origins must be a list of up to 20 http or https origins', 400);
    const kind = body.kind === 'server' ? 'server' : 'read';
    const share = body.kind === 'share';
    const secret = generateToken(32);
    const prefix = kind === 'server' ? 'wss' : 'wsk';
    const token = `${prefix}_${opened.site.site_id}_${secret}`;
    const keyId = generateToken(9);
    const now = Math.floor(Date.now() / 1000);
    await c.env.CORE.prepare(`
      INSERT INTO api_keys (key_id, sid, kind, label, key_hash, scopes, allowed_origins, created_at, share_token)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(
      keyId,
      opened.site.sid,
      kind,
      body.label || null,
      await sha256(secret),
      JSON.stringify(kind === 'server' ? ['server'] : share ? ['share'] : ['read']),
      JSON.stringify(origins),
      now,
      share ? token : null
    ).run();
    return json(c.req.raw, opened.principal, { key_id: keyId, key: token }, 201);
  });

  app.get('/api/v1/sites/:site/api-keys', async (c) => {
    const opened = await openSite(c.req.raw, c.env, c.req.param('site'));
    if (opened instanceof Response) return opened;
    const denied = assertOwner(opened.principal);
    if (denied) return denied;
    const rows = await c.env.CORE.prepare(
      'SELECT key_id, kind, label, scopes, share_token, created_at, last_used_day, revoked_at FROM api_keys WHERE sid = ? ORDER BY created_at DESC'
    ).bind(opened.site.sid).all<{ scopes: string; share_token: string | null } & Record<string, unknown>>();
    // Only share links keep their token, so the owner can copy them again. Other keys show no secret.
    const data = rows.results.map(({ share_token, scopes, ...rest }) => ({
      ...rest,
      scopes: JSON.parse(scopes || '[]') as string[],
      share_key: share_token,
    }));
    return json(c.req.raw, opened.principal, { data });
  });

  app.delete('/api/v1/sites/:site/api-keys/:id', async (c) => {
    const opened = await openSite(c.req.raw, c.env, c.req.param('site'));
    if (opened instanceof Response) return opened;
    const denied = assertOwner(opened.principal);
    if (denied) return denied;
    await c.env.CORE.prepare(
      'UPDATE api_keys SET revoked_at = ? WHERE key_id = ? AND sid = ?'
    ).bind(Math.floor(Date.now() / 1000), c.req.param('id'), opened.site.sid).run();
    return json(c.req.raw, opened.principal, { revoked: true });
  });

  app.get('/api/v1/sites/:site/members', async (c) => {
    const opened = await openSite(c.req.raw, c.env, c.req.param('site'));
    if (opened instanceof Response) return opened;
    const denied = assertOwner(opened.principal);
    if (denied) return denied;
    const rows = await c.env.CORE.prepare(`
      SELECT u.email AS email, m.role AS role, (u.pw_hash IS NULL) AS pending
      FROM site_members m JOIN users u ON u.user_id = m.user_id
      WHERE m.sid = ? ORDER BY u.email
    `).bind(opened.site.sid).all<{ email: string; role: string; pending: number }>();
    return json(c.req.raw, opened.principal, { data: rows.results.map((row) => ({ ...row, pending: Boolean(row.pending) })) });
  });

  app.put('/api/v1/sites/:site/members', async (c) => {
    const opened = await openSite(c.req.raw, c.env, c.req.param('site'));
    if (opened instanceof Response) return opened;
    const denied = assertOwner(opened.principal);
    if (denied) return denied;
    const body = (await c.req.json<{ email?: unknown; role?: unknown; remove?: unknown }>().catch(() => null)) ?? {};
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (!/^[^\s@]+@[^\s@]+$/.test(email) || email.length > 254) return errorResponse('invalid_email', 'Enter a valid email address', 400);
    if (body.remove !== true && body.role !== 'owner' && body.role !== 'viewer') return errorResponse('invalid_role', 'Role must be owner or viewer', 400);
    const user = await c.env.CORE.prepare('SELECT user_id, pw_hash FROM users WHERE lower(email) = ?').bind(email).first<{ user_id: string; pw_hash: string | null }>();

    if (body.remove === true) {
      if (!user) return errorResponse('not_found', 'No user with that email', 404);
      await c.env.CORE.prepare('DELETE FROM site_members WHERE sid = ? AND user_id = ?').bind(opened.site.sid, user.user_id).run();
      // A person who was invited, never set a password and belongs nowhere else is removed entirely.
      if (!user.pw_hash) await removePendingUser(c.env, user.user_id);
      return json(c.req.raw, opened.principal, { removed: true });
    }

    const role = body.role as 'owner' | 'viewer';
    const now = Math.floor(Date.now() / 1000);
    let userId = user?.user_id;
    let invite: { url: string; expires_at: number } | undefined;
    if (!userId) {
      userId = `local:${generateToken(9)}`;
      await c.env.CORE.prepare(`
        INSERT INTO users (user_id, provider, email, pw_hash, role, created_at) VALUES (?, 'local', ?, NULL, 'viewer', ?)
      `).bind(userId, email, now).run();
    }
    // A pending person gets a fresh link each time the owner saves them again.
    if (!user || !user.pw_hash) {
      const issued = await createInvite(c.env, userId, now);
      invite = { url: `${new URL(c.req.url).origin}/invite/${issued.token}`, expires_at: issued.expiresAt };
    }
    await c.env.CORE.prepare(`
      INSERT INTO site_members (sid, user_id, role) VALUES (?, ?, ?)
      ON CONFLICT(sid, user_id) DO UPDATE SET role = excluded.role
    `).bind(opened.site.sid, userId, role).run();
    return json(c.req.raw, opened.principal, { user_id: userId, role, ...(invite ? { invite } : {}) });
  });

  app.get('/api/v1/sites/:site/utm-links', async (c) => {
    const opened = await openSite(c.req.raw, c.env, c.req.param('site'));
    if (opened instanceof Response) return opened;
    const range = rangeFor(c.req.raw, opened.site);
    if (range instanceof Response) return range;
    const rows = await c.env.CORE.prepare(
      'SELECT id, label, base_url, utm_source, utm_medium, utm_campaign, utm_content, utm_term, full_url, created_at FROM utm_links WHERE sid = ? ORDER BY created_at DESC'
    ).bind(opened.site.sid).all<{ id: number; utm_source: string | null; utm_medium: string | null; utm_campaign: string | null; utm_content: string | null; utm_term: string | null }>();
    const data = await utmLinksWithTraffic(c.env, opened.site, range, rows.results);
    return json(c.req.raw, opened.principal, { data });
  });

  app.get('/api/v1/sites/:site/utm-args', async (c) => {
    const opened = await openSite(c.req.raw, c.env, c.req.param('site'));
    if (opened instanceof Response) return opened;
    const range = rangeFor(c.req.raw, opened.site);
    if (range instanceof Response) return range;
    return json(c.req.raw, opened.principal, envelope(opened.site, range, await utmArgs(c.env, opened.site, range), null, 60), 200, 60);
  });

  app.get('/api/v1/sites/:site/properties', async (c) => {
    const opened = await openSite(c.req.raw, c.env, c.req.param('site'));
    if (opened instanceof Response) return opened;
    const range = rangeFor(c.req.raw, opened.site);
    if (range instanceof Response) return range;
    return json(c.req.raw, opened.principal, envelope(opened.site, range, await properties(c.env, opened.site, range), null, 60), 200, 60);
  });

  app.post('/api/v1/sites/:site/utm-links', async (c) => {
    const opened = await openSite(c.req.raw, c.env, c.req.param('site'));
    if (opened instanceof Response) return opened;
    const denied = assertOwner(opened.principal);
    if (denied) return denied;
    const body = await c.req.json<{ label?: string; base_url?: string; utm_source?: string; utm_medium?: string; utm_campaign?: string; utm_content?: string; utm_term?: string }>();
    if (!body.base_url) return errorResponse('invalid_url', 'Base URL is required', 400);
    const host = hostOf(body.base_url);
    const domains = JSON.parse(opened.site.domains || '[]') as string[];
    if (!host || !hostMatchesAnyDomain(host, domains)) {
      return errorResponse('invalid_url', 'Base URL must use the site domain or a subdomain', 400);
    }
    const url = new URL(body.base_url);
    const fields = [
      ['utm_source', body.utm_source],
      ['utm_medium', body.utm_medium],
      ['utm_campaign', body.utm_campaign],
      ['utm_content', body.utm_content],
      ['utm_term', body.utm_term],
    ] as const;
    for (const [key, value] of fields) {
      if (value) url.searchParams.set(key, value.toLowerCase());
    }
    const now = Math.floor(Date.now() / 1000);
    const result = await c.env.CORE.prepare(`
      INSERT INTO utm_links (sid, label, base_url, utm_source, utm_medium, utm_campaign, utm_content, utm_term, full_url, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(
      opened.site.sid, body.label || null, body.base_url,
      body.utm_source || null, body.utm_medium || null, body.utm_campaign || null,
      body.utm_content || null, body.utm_term || null, url.toString(), now
    ).run();
    return json(c.req.raw, opened.principal, { id: result.meta.last_row_id, full_url: url.toString() }, 201);
  });

  app.delete('/api/v1/sites/:site/utm-links/:id', async (c) => {
    const opened = await openSite(c.req.raw, c.env, c.req.param('site'));
    if (opened instanceof Response) return opened;
    const denied = assertOwner(opened.principal);
    if (denied) return denied;
    await c.env.CORE.prepare('DELETE FROM utm_links WHERE id = ? AND sid = ?')
      .bind(Number(c.req.param('id')), opened.site.sid).run();
    return json(c.req.raw, opened.principal, { deleted: true });
  });

  app.get('/api/v1/sites/:site/heatmap', async (c) => {
    const opened = await openSite(c.req.raw, c.env, c.req.param('site'));
    if (opened instanceof Response) return opened;
    const query = parseHeatQuery(new URL(c.req.url), opened.site);
    if (query instanceof Response) return query;
    const body = await heatmapForRange(c.env, opened.site, query, query.path, query.device);
    return json(c.req.raw, opened.principal, body, 200, 30);
  });

  app.get('/api/v1/sites/:site/visits', async (c) => {
    const opened = await openSite(c.req.raw, c.env, c.req.param('site'));
    if (opened instanceof Response) return opened;
    const url = new URL(c.req.url);
    const filters = parseVisitFilters(url, opened.site);
    if (filters instanceof Response) return filters;
    const from = url.searchParams.get('from');
    const to = url.searchParams.get('to');
    if (from && to && /^\d{4}-\d{2}-\d{2}$/.test(from) && /^\d{4}-\d{2}-\d{2}$/.test(to) && from <= to) {
      return json(c.req.raw, opened.principal, await visitSpan(c.env, opened.site, from, to, filters), 200, 15);
    }
    return json(c.req.raw, opened.principal, await listVisits(c.env, opened.site, filters), 200, 15);
  });

  app.get('/api/v1/sites/:site/visits/:vh', async (c) => {
    const opened = await openSite(c.req.raw, c.env, c.req.param('site'));
    if (opened instanceof Response) return opened;
    const day = new URL(c.req.url).searchParams.get('day') || '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
      return errorResponse('invalid_day', 'day must be YYYY-MM-DD', 400);
    }
    const sessionRaw = new URL(c.req.url).searchParams.get('session');
    const sessionIndex = sessionRaw == null || sessionRaw === '' ? 0 : Number(sessionRaw);
    if (!Number.isFinite(sessionIndex) || sessionIndex < 0) {
      return errorResponse('invalid_session', 'session must be >= 0', 400);
    }
    const body = await visitTimeline(c.env, opened.site, day, c.req.param('vh'), sessionIndex);
    return json(c.req.raw, opened.principal, body, 200, 15);
  });

  app.get('/api/v1/sites/:site/funnels', async (c) => {
    const opened = await openSite(c.req.raw, c.env, c.req.param('site'));
    if (opened instanceof Response) return opened;
    const range = rangeFor(c.req.raw, opened.site);
    if (range instanceof Response) return range;
    const funnels = await listFunnels(c.env, opened.site);
    const reports = await funnelReports(c.env, opened.site, funnels, range.from, range.to);
    const data = funnels.map((funnel) => ({ ...funnel, ...reports.get(funnel.funnel_id) }));
    return json(c.req.raw, opened.principal, { data });
  });

  app.post('/api/v1/sites/:site/funnels', async (c) => {
    const opened = await openSite(c.req.raw, c.env, c.req.param('site'));
    if (opened instanceof Response) return opened;
    const denied = assertOwner(opened.principal);
    if (denied) return denied;
    const body = (await c.req.json<{ name?: unknown; steps?: unknown }>().catch(() => null)) ?? {};
    const rawSteps = Array.isArray(body.steps) && body.steps.every((step) => typeof step === 'string') ? (body.steps as string[]) : [];
    const steps = rawSteps.map((step) => step.trim()).filter(Boolean).slice(0, 8);
    if (typeof body.name !== 'string' || !body.name.trim() || steps.length < 2) return errorResponse('invalid_funnel', 'Name and at least two steps are required', 400);
    const funnelId = await saveFunnel(c.env, opened.site, body.name.trim().slice(0, 80), steps);
    return json(c.req.raw, opened.principal, { funnel_id: funnelId }, 201);
  });

  app.delete('/api/v1/sites/:site/funnels/:id', async (c) => {
    const opened = await openSite(c.req.raw, c.env, c.req.param('site'));
    if (opened instanceof Response) return opened;
    const denied = assertOwner(opened.principal);
    if (denied) return denied;
    await deleteFunnel(c.env, opened.site, Number(c.req.param('id')));
    return json(c.req.raw, opened.principal, { deleted: true });
  });

  app.get('/api/v1/sites/:site/retention', async (c) => {
    const opened = await openSite(c.req.raw, c.env, c.req.param('site'));
    if (opened instanceof Response) return opened;
    return json(c.req.raw, opened.principal, await retentionReport(c.env, opened.site));
  });

  app.get('/api/v1/fx', async (c) => {
    const opened = await open(c.req.raw, c.env);
    if (opened instanceof Response) return opened;
    return json(c.req.raw, opened.principal, { data: await fxTable(c.env) });
  });

  app.put('/api/v1/fx', async (c) => {
    const opened = await open(c.req.raw, c.env);
    if (opened instanceof Response) return opened;
    const denied = assertOwner(opened.principal);
    if (denied) return denied;
    const body = await c.req.json<{ code?: string; usd_per_unit?: number }>();
    const code = (body.code || '').toUpperCase();
    if (!/^[A-Z]{3}$/.test(code) || !body.usd_per_unit || body.usd_per_unit <= 0) {
      return errorResponse('invalid_fx', 'Need a 3-letter code and a positive USD rate', 400);
    }
    await c.env.CORE.prepare(`
      INSERT INTO fx_rates (code, usd_per_unit, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(code) DO UPDATE SET usd_per_unit = excluded.usd_per_unit, updated_at = excluded.updated_at
    `).bind(code, body.usd_per_unit, Math.floor(Date.now() / 1000)).run();
    return json(c.req.raw, opened.principal, { saved: true });
  });
}
