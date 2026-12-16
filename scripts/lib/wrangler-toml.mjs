/**
 * Pure edit of wrangler.toml text for scripts/setup.mjs, kept apart so a test can run it.
 */

const R2_BLOCK = '(?:# ?)?\\[\\[r2_buckets\\]\\]\\n(?:# ?)?binding = "BACKUPS"\\n(?:# ?)?bucket_name = "wispstat-backups"\\n(?:# [^\\n]*\\n?)*';

export function patchWranglerToml(toml, { coreId, ingestId, kvId, coreDatabaseIdVar, enableR2 }) {
  let out = toml;
  out = out.replace(
    /database_name = "wispstat-core"\ndatabase_id = "[^"]+"/,
    `database_name = "wispstat-core"\ndatabase_id = "${coreId}"`
  );
  out = out.replace(
    /database_name = "wispstat-ingest"\ndatabase_id = "[^"]+"/,
    `database_name = "wispstat-ingest"\ndatabase_id = "${ingestId}"`
  );
  out = out.replace(/binding = "SALTS"\nid = "[^"]+"/, `binding = "SALTS"\nid = "${kvId}"`);

  const block = new RegExp(R2_BLOCK);
  if (enableR2) {
    out = out.replace(block, '[[r2_buckets]]\nbinding = "BACKUPS"\nbucket_name = "wispstat-backups"\n');
  } else {
    out = out.replace(
      block,
      '# [[r2_buckets]]\n# binding = "BACKUPS"\n# bucket_name = "wispstat-backups"\n# Optional: enable after: npx wrangler r2 bucket create wispstat-backups\n'
    );
  }

  // The committed file serves the HeyEddi demo host. Someone else's account does not own that zone.
  out = out.replace(/\n?\[\[routes\]\]\npattern = "hey\.heyeddi\.com"\ncustom_domain = true\n?/, '\n');

  if (coreDatabaseIdVar) {
    if (/D1_CORE_DATABASE_ID\s*=/.test(out)) {
      out = out.replace(/D1_CORE_DATABASE_ID\s*=\s*"[^"]*"/, `D1_CORE_DATABASE_ID = "${coreId}"`);
    } else if (/\[vars\]/.test(out)) {
      out = out.replace(/(\[vars\]\n)/, `$1D1_CORE_DATABASE_ID = "${coreId}"\n`);
    }
  }
  return out;
}
