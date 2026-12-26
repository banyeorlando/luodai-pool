import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const [a,b] = ['base','lab'].map(label => JSON.parse(readFileSync(new URL('./results/'+label+'.json',import.meta.url))));
for (const key of ['node','cpu','seed','latency']) assert.equal(a[key], b[key]);
const table = {};
for (const key of ['physics','guide','live','tick','ai']) {
  assert.equal(a[key].n,b[key].n);
  for (const build of [a,b]) {
    for (const hashes of build[key].hashes ?? []) assert.equal(hashes.length,1,'nondeterministic '+key);
  }
  const {p50:old50,p95:old95,p99:old99,perSec:oldRate} = a[key];
  const {p50,p95,p99,perSec} = b[key];
  const gainPct = +((perSec/oldRate-1)*100).toFixed(1);
  const unchanged = a[key].hashes?.filter((x,i) => x[0]===b[key].hashes[i][0]).length;
  table[key] = {n:a[key].n, old50, p50, old95, p95, old99, p99, oldRate, perSec, gainPct, unchanged};
}
console.table(table);
console.log('Peak RSS in KiB',a.peakRssKiB,b.peakRssKiB);
