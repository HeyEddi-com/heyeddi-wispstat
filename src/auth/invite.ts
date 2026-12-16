/**
 * Invites: a person added to a site by email gets a one-time link to set a password.
 * No email is sent. The owner copies the link from Settings.
 */

import type { Env } from '../lib/types';
import { generateToken, sha256 } from '../lib/utils';

export const INVITE_TTL_SEC = 7 * 86400;

export async function createInvite(env: Env, userId: string, nowSec: number): Promise<{ token: string; expiresAt: number }> {
  const token = generateToken(32);
  const expiresAt = nowSec + INVITE_TTL_SEC;
  await env.CORE.batch([
    env.CORE.prepare('DELETE FROM invites WHERE user_id = ?').bind(userId),
    env.CORE.prepare('INSERT INTO invites (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)')
      .bind(await sha256(token), userId, expiresAt, nowSec),
  ]);
  return { token, expiresAt };
}

/** Deletes a user who never set a password, if no site still lists them. */
export async function removePendingUser(env: Env, userId: string): Promise<void> {
  const left = await env.CORE.prepare('SELECT 1 AS x FROM site_members WHERE user_id = ? LIMIT 1').bind(userId).first();
  if (left) return;
  await env.CORE.batch([
    env.CORE.prepare('DELETE FROM invites WHERE user_id = ?').bind(userId),
    env.CORE.prepare('DELETE FROM users WHERE user_id = ? AND pw_hash IS NULL').bind(userId),
  ]);
}

export async function findInvite(env: Env, token: string, nowSec: number): Promise<{ userId: string; email: string } | null> {
  if (typeof token !== 'string' || token.length < 20 || token.length > 200) return null;
  const row = await env.CORE.prepare(`
    SELECT i.user_id AS user_id, u.email AS email FROM invites i JOIN users u ON u.user_id = i.user_id
    WHERE i.token_hash = ? AND i.expires_at > ? AND u.pw_hash IS NULL
  `).bind(await sha256(token), nowSec).first<{ user_id: string; email: string }>();
  return row ? { userId: row.user_id, email: row.email } : null;
}
