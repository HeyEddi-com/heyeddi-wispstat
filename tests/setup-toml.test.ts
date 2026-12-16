import { describe, expect, it } from 'vitest';
import tomlText from '../wrangler.toml?raw';
import { patchWranglerToml } from '../scripts/lib/wrangler-toml.mjs';

const ids = { coreId: 'core-id-1', ingestId: 'ingest-id-2', kvId: 'kv-id-3' };

describe('WS-32 setup patches wrangler.toml', () => {
  it('writes the new resource IDs', () => {
    const out = patchWranglerToml(tomlText, ids);
    expect(out).toContain('database_id = "core-id-1"');
    expect(out).toContain('database_id = "ingest-id-2"');
    expect(out).toMatch(/binding = "SALTS"\nid = "kv-id-3"/);
  });

  it('turns the R2 backup binding on, and the result still has exactly one binding', () => {
    const out = patchWranglerToml(tomlText, { ...ids, enableR2: true });
    expect(out).toMatch(/^\[\[r2_buckets\]\]\nbinding = "BACKUPS"\nbucket_name = "wispstat-backups"$/m);
    expect(out.match(/\[\[r2_buckets\]\]/g)).toHaveLength(1);
  });

  it('turns it off again, and switching on then off is stable', () => {
    const on = patchWranglerToml(tomlText, { ...ids, enableR2: true });
    const off = patchWranglerToml(on, { ...ids, enableR2: false });
    expect(off).toMatch(/^# \[\[r2_buckets\]\]\n# binding = "BACKUPS"\n# bucket_name = "wispstat-backups"$/m);
    expect(off).not.toMatch(/^\[\[r2_buckets\]\]/m);
    expect(patchWranglerToml(off, { ...ids, enableR2: false })).toBe(off);
  });

  it('drops the HeyEddi demo custom domain so a fork can deploy', () => {
    expect(tomlText).toContain('hey.heyeddi.com');
    const out = patchWranglerToml(tomlText, ids);
    expect(out).not.toContain('heyeddi.com"');
    expect(out).not.toContain('[[routes]]');
  });
});
