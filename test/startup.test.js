import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';

test('preload the exact four texture URLs with matching anonymous image credentials', async () => {
  const source = await readFile(new URL('../src/scene.js', import.meta.url), 'utf8');
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const ahead = [...html.matchAll(/<link rel="preload" as="image" crossorigin="anonymous" href="\.\/src\/assets\/([^"]+)"/g)];
  const names = [...source.matchAll(/new URL\('\.\/assets\/([^']+\.jpg)'/g)].map(m => m[1]);
  assert.equal(names.length, 4);
  assert.deepEqual(ahead.map(m => m[1]).sort(), names.sort());
});
