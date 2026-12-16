import { env } from 'cloudflare:test';
import coreSql from '../migrations/core/0001_initial_schema.sql?raw';
import sessionsSql from '../migrations/core/0002_sessions.sql?raw';
import propsConsentSql from '../migrations/core/0003_props_consent.sql?raw';
import heatmapSql from '../migrations/core/0004_heatmap.sql?raw';
import productSql from '../migrations/core/0005_product_complete.sql?raw';
import shareTokenSql from '../migrations/core/0006_share_token.sql?raw';
import utmArgsSql from '../migrations/core/0007_utm_args.sql?raw';
import heatDeviceSql from '../migrations/core/0008_heat_device.sql?raw';
import digestWebhookSql from '../migrations/core/0009_digest_webhook.sql?raw';
import invitesSql from '../migrations/core/0010_invites.sql?raw';
import funnelDailySql from '../migrations/core/0011_funnel_daily.sql?raw';
import accountKeysSql from '../migrations/core/0012_account_keys.sql?raw';
import segmentDailySql from '../migrations/core/0013_segment_daily.sql?raw';
import ingestSql from '../migrations/ingest/0001_initial_schema.sql?raw';

let ready = false;

function statements(sql: string): string[] {
  return sql
    .split(';')
    .map((part) => part.replace(/--[^\n]*/g, '').trim())
    .filter((part) => part.length > 0);
}

async function runSql(db: D1Database, sql: string): Promise<void> {
  for (const statement of statements(sql)) {
    try {
      await db.prepare(statement).run();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (/already exists|duplicate column|UNIQUE constraint/i.test(message)) continue;
      throw error;
    }
  }
}

export async function applySchema(): Promise<void> {
  if (ready) return;
  await runSql(env.CORE, coreSql);
  await runSql(env.CORE, sessionsSql);
  await runSql(env.CORE, propsConsentSql);
  await runSql(env.CORE, heatmapSql);
  await runSql(env.CORE, productSql);
  await runSql(env.CORE, shareTokenSql);
  await runSql(env.CORE, utmArgsSql);
  await runSql(env.CORE, heatDeviceSql);
  await runSql(env.CORE, digestWebhookSql);
  await runSql(env.CORE, invitesSql);
  await runSql(env.CORE, funnelDailySql);
  await runSql(env.CORE, accountKeysSql);
  await runSql(env.CORE, segmentDailySql);
  await runSql(env.INGEST, ingestSql);
  ready = true;
}
