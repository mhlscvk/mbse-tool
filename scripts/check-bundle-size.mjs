// Fails when the JavaScript the landing page asks for directly (script and modulepreload tags of the built
// index.html) grows past the limit, or when the editor or diagram engine is preloaded there.
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { join } from 'node:path';

const LIMIT = 200 * 1024;
const dist = process.argv[2] ?? 'packages/web-client/dist';
const html = readFileSync(join(dist, 'index.html'), 'utf8');
const files = [...html.matchAll(/<(?:script|link)\b[^>]*?(?:src|href)="(\/assets\/[^"]+\.js)"/g)].map((m) => m[1]);
if (!files.length) {
  console.error('No JavaScript found in index.html');
  process.exit(1);
}
let total = 0;
for (const f of files) {
  const size = gzipSync(readFileSync(join(dist, f))).length;
  total += size;
  console.log(`${f}  ${(size / 1024).toFixed(1)} KB gzip`);
}
const heavy = files.filter((f) => /\/(monaco|elk)-/.test(f));
console.log(`total ${(total / 1024).toFixed(1)} KB gzip (limit ${LIMIT / 1024} KB)`);
if (heavy.length) console.error(`The landing page must not preload: ${heavy.join(', ')}`);
if (total > LIMIT || heavy.length) process.exit(1);
