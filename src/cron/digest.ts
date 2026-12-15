/**
 * Weekly Slack digest (opt-in per site). No visitor identifiers.
 * Covers the 7 closed days before today in the site's timezone, against the 7 before that.
 */

import type { Env, Site } from '../lib/types';
import { shiftDate } from '../lib/dates';
import { getLocalDate, isHttpsUrl } from '../lib/utils';
import { anomalies, type Callout } from '../api/anomaly';
import { movers } from '../api/movers';
import { siteSummary } from '../api/queries';

export interface DigestInput {
  siteName: string;
  from: string;
  to: string;
  visitors: number;
  pv: number;
  visitorsDelta: number | null;
  pvDelta: number | null;
  conversions: number;
  conversionsDelta: number | null;
  revenue: number;
  currency: string;
  mover: { referrer: string; change: number } | null;
  anomaly: Callout | null;
}

function pct(delta: number | null): string {
  if (delta == null) return 'no earlier week';
  const value = Math.round(delta * 1000) / 10;
  return `${value > 0 ? '+' : ''}${value}%`;
}

export function digestText(input: DigestInput): string {
  const lines = [
    `*Wispstat · ${input.siteName}* (${input.from} to ${input.to})`,
    `Visitors ${input.visitors} (${pct(input.visitorsDelta)}) · pageviews ${input.pv} (${pct(input.pvDelta)})`,
  ];
  if (input.conversions > 0 || input.conversionsDelta != null) {
    const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: input.currency }).format(input.revenue);
    lines.push(`Conversions ${input.conversions} (${pct(input.conversionsDelta)}) · revenue ${money}`);
  }
  if (input.mover) {
    lines.push(`Biggest referrer change: ${input.mover.referrer} ${input.mover.change > 0 ? '+' : ''}${input.mover.change} visitors`);
  }
  if (input.anomaly) {
    const a = input.anomaly;
    const because = a.drivers.length ? ` because of ${a.drivers.map((d) => d.referrer).join(', ')}` : '';
    lines.push(`Unusual day: ${a.day} had ${a.visitors} visitors against ${Math.round(a.baseline)} usual (${pct(a.change)})${because}`);
  }
  if (input.visitors === 0 && input.pv === 0) lines.push('No traffic in this period.');
  return lines.join('\n');
}

export async function buildDigest(env: Env, site: Site, nowSec: number): Promise<string> {
  const to = shiftDate(getLocalDate(nowSec, site.tz || 'UTC'), -1);
  const range = { from: shiftDate(to, -6), to };
  const summary = await siteSummary(env, site, range);
  const groups = await movers(env, site, range);
  const referrers = groups.find((group) => group.dim === 'ref_host');
  const biggest = [...(referrers?.gains || []), ...(referrers?.losses || [])]
    .sort((a, b) => Math.abs(b.change) - Math.abs(a.change))[0];
  const { callouts } = await anomalies(env, site, range);
  return digestText({
    siteName: site.name,
    from: range.from,
    to: range.to,
    visitors: summary.visitors,
    pv: summary.pv,
    visitorsDelta: summary.delta.visitors,
    pvDelta: summary.delta.pv,
    conversions: summary.conversions,
    conversionsDelta: summary.delta.conversions,
    revenue: summary.revenue,
    currency: site.currency || 'USD',
    mover: biggest ? { referrer: biggest.k, change: biggest.change } : null,
    anomaly: callouts[0] || null,
  });
}

export async function runWeeklyDigest(
  env: Env,
  fallbackWebhook: string | undefined,
  nowSec = Math.floor(Date.now() / 1000)
): Promise<{ sent: number; skipped: number; failed: number }> {
  const sites = await env.CORE.prepare(`
    SELECT sid, site_id, name, tz, currency, reporting_currency, domains, sessions_enabled, digest_enabled, digest_webhook
    FROM sites WHERE digest_enabled = 1
  `).all<Site & { digest_webhook: string | null }>();
  let sent = 0;
  let skipped = 0;
  let failed = 0;
  for (const row of sites.results) {
    const webhook = row.digest_webhook || fallbackWebhook;
    if (!webhook || !isHttpsUrl(webhook)) {
      skipped += 1;
      continue;
    }
    try {
      const site = { ...row, sessions_enabled: Boolean(row.sessions_enabled), digest_enabled: true } as Site;
      const response = await fetch(webhook, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text: await buildDigest(env, site, nowSec) }),
      });
      if (response.ok) sent += 1;
      else failed += 1;
    } catch {
      // One site's bad webhook must not stop the rest.
      failed += 1;
    }
  }
  return { sent, skipped, failed };
}
