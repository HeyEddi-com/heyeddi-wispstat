/**
 * Isolate-local request damper.
 */

import type { Env } from './types';
import { coarseIpHash } from './utils';

const buckets = new Map<string, { start: number; count: number }>();

interface LimitConfig {
  perSiteLimit: number;
  perSitePeriod: number;
  perIpLimit: number;
  perIpPeriod: number;
}

export function allowRequest(key: string, limit: number, periodSec: number, nowSec: number): boolean {
  const current = buckets.get(key);
  if (!current || nowSec - current.start >= periodSec) {
    buckets.set(key, { start: nowSec, count: 1 });
    return true;
  }
  current.count += 1;
  return current.count <= limit;
}

export function withinLimits(siteId: string, ip: string, nowSec: number, limits: LimitConfig): boolean {
  const siteOk = allowRequest(`site:${siteId}`, limits.perSiteLimit, limits.perSitePeriod, nowSec);
  const ipOk = allowRequest(`ip:${siteId}:${coarseIpHash(ip || '0')}`, limits.perIpLimit, limits.perIpPeriod, nowSec);
  return siteOk && ipOk;
}

/**
 * Beacon limits. Counting stays in isolate memory: a KV read and write per beacon would use
 * the free plan's daily KV write budget in minutes. Each isolate enforces the limits for the
 * traffic it sees, which is enough to stop one noisy client or site from filling the database.
 */
export async function enforceLimits(_env: Env, siteId: string, ip: string, nowSec: number, limits: LimitConfig): Promise<boolean> {
  return withinLimits(siteId, ip, nowSec, limits);
}
