import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { buildOfflineWorker } from '../scripts/build-offline.mjs';

const root = 'https://example.test/demo/pool/';
const asset = name => new URL(name, root).href;

async function fixture(t) {
  const path = await mkdtemp(join(tmpdir(), 'luodai-offline-'));
  t.after(() => rm(path, { recursive: true, force: true }));
  await mkdir(join(path, 'assets'));
  await writeFile(join(path, 'index.html'), '<script src="./assets/main-old.js"></script>');
  await writeFile(join(path, 'manifest.webmanifest'), '{"start_url":"./"}');
  await writeFile(join(path, 'assets', 'main-old.js'), 'old release');
  await writeFile(join(path, 'assets', 'worker-old.js'), 'old AI');
  await writeFile(join(path, 'assets', 'cloth.jpg'), 'cloth source');
  return path;
}

function executeWorker(source, storage, { controlled = [], failInstall = false, inspect = () => {} } = {}) {
  const handlers = new Map();
  const network = new Map();
  let skipped = 0;
  let claimed = 0;
  const self = {
    registration: { scope: root },
    location: new URL(root),
    addEventListener: (name, callback) => handlers.set(name, callback),
    clients: {
      matchAll: async () => controlled.map(url => ({ url })),
      claim: async () => { claimed++; },
    },
    skipWaiting: async () => { skipped++; },
  };
  const caches = {
    keys: async () => [...storage.keys()],
    delete: async name => storage.delete(name),
    open: async name => {
      if (!storage.has(name)) storage.set(name, new Map());
      const records = storage.get(name);
      return {
        addAll: async requests => {
          inspect(requests);
          if (failInstall) throw new Error('wrong release');
          for (const request of requests) {
            assert.match(request.integrity, /^sha256-[A-Za-z0-9+/]{43}=$/);
            assert.equal(request.cache, 'reload');
            records.set(request.url, network.get(request.url) ?? 'installed');
          }
        },
        match: async location => records.get(typeof location === 'string' ? location : location.url),
      };
    },
  };
  runInNewContext(source, { self, caches, URL, Request, Response, fetch: async request => network.get(request.url ?? request) ?? 'network' });
  const fire = (name, values = {}) => {
    let task;
    handlers.get(name)?.({ ...values, respondWith: promise => { task = promise; }, waitUntil: promise => { task = promise; } });
    return task;
  };
  return { fire, network, get skipped() { return skipped; }, get claimed() { return claimed; } };
}

test('the offline manifest is deterministic and changes when the shell changes', async t => {
  const folder = await fixture(t);
  const filename = join(folder, 'sw.js');
  await buildOfflineWorker(folder);
  const initial = await readFile(filename, 'utf8');
  assert.match(initial, /assets\/worker-old\.js/);
  assert.match(initial, /assets\/cloth\.jpg/);
  await buildOfflineWorker(folder);
  assert.equal(await readFile(filename, 'utf8'), initial);
  await writeFile(join(folder, 'index.html'), '<h1>New shell</h1>');
  await buildOfflineWorker(folder);
  assert.notEqual(await readFile(filename, 'utf8'), initial);
});

test('navigation stays on one complete release and a failed update preserves the old cache', async t => {
  const folder = await fixture(t);
  const storage = new Map([['other-app', new Map()]]);
  await buildOfflineWorker(folder);
  const previousSource = await readFile(join(folder, 'sw.js'), 'utf8');
  const previous = executeWorker(previousSource, storage);
  previous.network.set(asset('index.html'), 'old shell');
  previous.network.set(asset('assets/worker-old.js'), 'old AI');
  await previous.fire('install');
  await previous.fire('activate');
  previous.network.set(asset('index.html'), 'new shell online');
  assert.equal(await previous.fire('fetch', { request: { url: root, mode: 'navigate', method: 'GET' } }), 'old shell');
  assert.equal(previous.fire('fetch', { request: { url: asset('api/status'), mode: 'same-origin', method: 'GET' } }), undefined);
  assert.equal(previous.claimed, 1);

  await rm(join(folder, 'assets', 'worker-old.js'));
  await writeFile(join(folder, 'assets', 'worker-new.js'), 'new AI');
  await buildOfflineWorker(folder);
  const nextSource = await readFile(join(folder, 'sw.js'), 'utf8');
  const failed = executeWorker(nextSource, storage, { failInstall: true });
  await assert.rejects(failed.fire('install'), /wrong release/);
  assert.equal(storage.size, 2);

  const next = executeWorker(nextSource, storage, { controlled: [root] });
  next.network.set(asset('index.html'), 'new shell');
  await next.fire('install');
  await next.fire('message', { data: { type: 'activate-release' }, source: { url: root } });
  await next.fire('activate');
  assert.equal(next.skipped, 1);
  assert.equal(await next.fire('fetch', { request: { url: root, mode: 'navigate', method: 'GET' } }), 'new shell');
  assert.equal(await next.fire('fetch', { request: { url: asset('assets/worker-old.js'), mode: 'same-origin', method: 'GET' } }), 'old AI');
  assert.equal(storage.size, 3);
  const coldStart = executeWorker(nextSource, storage, { controlled: ['https://example.test/unrelated/'] });
  await coldStart.fire('activate');
  assert.equal(storage.size, 2);
  assert.ok(storage.has('other-app'));
});

test('offline SVG symbol references use the cached sprite without its fragment', async t => {
  const folder = await fixture(t);
  await mkdir(join(folder, 'icons'));
  await writeFile(join(folder, 'icons/play.svg'), '<svg/>');
  await buildOfflineWorker(folder);
  const worker = executeWorker(await readFile(join(folder, 'sw.js'), 'utf8'), new Map());
  worker.network.set(asset('icons/play.svg'), 'icons');
  await worker.fire('install');
  worker.network.clear();
  for (const symbol of ['menu', 'left', 'guide']) {
    const request = { url: asset('icons/play.svg#' + symbol), method: 'GET', mode: 'same-origin' };
    assert.equal(await worker.fire('fetch', { request }), 'icons');
  }
});

test('hashed Vite assets reuse HTTP cache with an integrity-checked reload on failure', async t => {
  const folder = await fixture(t);
  const hashed = 'assets/three-webgl-CKUPQNvr.js';
  await writeFile(join(folder, hashed), 'immutable');
  await buildOfflineWorker(folder);
  const seen = [];
  const storage = new Map();
  const worker = executeWorker(await readFile(join(folder, 'sw.js'), 'utf8'), storage, {
    inspect(requests) {
      seen.push(requests);
      if (seen.length === 1) throw new Error('damaged HTTP cache');
    },
  });
  await worker.fire('install');
  assert.equal(seen.length, 2);
  for (const request of seen[0]) {
    assert.equal(request.cache, request.url === asset(hashed) ? 'default' : 'reload');
    assert.equal(request.integrity, seen[1].find(other => other.url === request.url).integrity);
  }
  assert.equal(storage.size, 1);
});
