import { readFileSync } from 'node:fs';
const { nodes, samples } = JSON.parse(readFileSync(process.argv[2]));
const self = new Map();
for (const { hitCount, callFrame: { functionName, url } } of nodes) {
  const key = (url.split('/').pop() || 'native') + '/' + (functionName || '<anon>');
  self.set(key, (self.get(key) ?? 0) + hitCount);
}
console.log('V8 CPU samples:',samples.length, '(self time)');
for (const [fn,n] of [...self].sort((a,b) => b[1]-a[1]).slice(0,18)) {
  console.log(fn,n,(n*100/samples.length).toFixed(2)+'%');
}
