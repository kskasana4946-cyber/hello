// Checks that public/data/bhiwadi.json still has the committed roads and buildings, byte for byte,
// and that the original pois (story code looks some up by name) are kept first and unchanged.
// Usage: node tools/bhiwadi/verify-unchanged.mjs [git-ref, default HEAD]
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const here = path.dirname(new URL(import.meta.url).pathname);
const ref = process.argv[2] || 'HEAD';
const old = JSON.parse(execFileSync('git', ['show', `${ref}:public/data/bhiwadi.json`], { cwd: here, maxBuffer: 1 << 28 }).toString());
const cur = JSON.parse(fs.readFileSync(path.join(here, '../../public/data/bhiwadi.json'), 'utf8'));
const base = JSON.parse(fs.readFileSync(path.join(here, 'places-base.json'), 'utf8'));
let ok = true;
for (const k of ['roads', 'buildings']) {
  const same = JSON.stringify(old[k]) === JSON.stringify(cur[k]);
  console.log(`${k}: ${cur[k].length} ${same ? 'identical' : 'CHANGED'} to ${ref}`);
  ok &&= same;
}
const poisKept = JSON.stringify(cur.pois.slice(0, base.pois.length)) === JSON.stringify(base.pois);
const areasKept = JSON.stringify(cur.areas.slice(0, base.areas.length)) === JSON.stringify(base.areas);
console.log(`original ${base.pois.length} pois kept first: ${poisKept}; original ${base.areas.length} areas kept first: ${areasKept}`);
const size = fs.statSync(path.join(here, '../../public/data/bhiwadi.json')).size;
console.log(`size ${(size / 1024).toFixed(0)} KB (limit 1600 KB)`);
if (!ok || !poisKept || !areasKept || size > 1600 * 1024) process.exit(1);
