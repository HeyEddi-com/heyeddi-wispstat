/**
 * Failed-attempt throttle for login and claim. KV is written only on a failure,
 * so normal sign-ins cost no writes. Fixed one-minute window, per address and per account.
 */

import type { Env } from '../lib/types';
import { base64UrlEncode, sha256 } from '../lib/utils';

export const AUTH_FAIL_LIMIT = 5;
const WINDOW_SEC = 60;

/**
 * Each failure bumps two counters, and a request is refused when either is full:
 *  - the address counter caps one address trying many accounts (password spraying);
 *  - the account counter has no address in it, so it caps one account (or the claim form,
 *    keyed 'claim') however many addresses the guesses come from.
 * A global lockout beyond that would let anyone lock the owner out, so there is none.
 */
async function keysFor(ip: string, account: string, nowSec: number): Promise<string[]> {
  const window = Math.floor(nowSec / WINDOW_SEC);
  const ipKey = base64UrlEncode(await sha256(`ip|${ip}`)).slice(0, 22);
  const keys = [`authfail:ip:${ipKey}:${window}`];
  if (account) {
    keys.push(`authfail:acct:${base64UrlEncode(await sha256(`acct|${account.toLowerCase()}`)).slice(0, 22)}:${window}`);
  }
  return keys;
}

/** True when either the address or the account already failed too often this minute. */
export async function authBlocked(env: Env, ip: string, account: string, nowSec: number): Promise<boolean> {
  for (const key of await keysFor(ip, account, nowSec)) {
    if (Number((await env.SALTS.get(key)) || '0') >= AUTH_FAIL_LIMIT) return true;
  }
  return false;
}

export async function authFailed(env: Env, ip: string, account: string, nowSec: number): Promise<void> {
  for (const key of await keysFor(ip, account, nowSec)) {
    const next = Number((await env.SALTS.get(key)) || '0') + 1;
    await env.SALTS.put(key, String(next), { expirationTtl: 2 * WINDOW_SEC });
  }
}
