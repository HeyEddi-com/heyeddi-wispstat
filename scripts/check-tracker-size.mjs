/**
 * Fails when a built tracker is over its gzip budget. Run after `npm run build`.
 * The product promise is a tracker of 2 KB or less, gzipped.
 */

import { readFileSync, existsSync } from 'fs';
import { gzipSync } from 'zlib';

const BUDGET_BYTES = 2048;
const files = ['dist/assets/ws.js', 'dist/assets/ws-consent.js'];

let failed = false;
for (const file of files) {
  if (!existsSync(file)) {
    console.error(`${file} is missing. Run npm run build first.`);
    failed = true;
    continue;
  }
  const size = gzipSync(readFileSync(file), { level: 9 }).length;
  const ok = size <= BUDGET_BYTES;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${file}: ${size} bytes gzipped (budget ${BUDGET_BYTES})`);
  if (!ok) failed = true;
}
process.exit(failed ? 1 : 0);
