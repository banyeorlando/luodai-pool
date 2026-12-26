// Run the shipped entry and native audio graph in clean profiles. Silence test output only.
import assert from 'node:assert/strict';
import { chromium, webkit } from './.browser/node_modules/playwright-core/index.mjs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const root = resolve(process.argv[2] || '.');
const { createRoomServer } = await import(pathToFileURL(resolve(root, 'server/http.mjs')));
const worker = await readFile(resolve(root, 'dist/sw.js'), 'utf8');
const bank = JSON.parse(worker.match(/const FILES = (.*);/)[1]).filter(([name]) => name.endsWith('.wav'));
assert.equal(bank.length, 1);
const [[file, hash]] = bank;
const data = await readFile(resolve(root, 'dist', file));
assert.equal(hash, 'sha256-' + createHash('sha256').update(data).digest('base64'));
const server = createRoomServer({ assets: resolve(root, 'dist') });
await new Promise(r => server.listen(0, '127.0.0.1', r));
const url = 'http://127.0.0.1:' + server.address().port + '/';

async function check(engine) {
  const browser = await engine.launch(engine === chromium ? { channel: 'chrome', args: ['--enable-gpu', '--mute-audio'] } : {});
  try {
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce',
    });
    page.setDefaultTimeout(100000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(() => {
      let seed = 2601226;
      Math.random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
      window.voices = [];
      const { connect } = AudioNode.prototype;
      AudioNode.prototype.connect = function(target, ...args) {
        if (target === this.context.destination) {
          const mute = this.context.createGain();
          mute.gain.value = 0;
          connect.call(mute, target);
          target = mute;
        }
        return connect.call(this, target, ...args);
      };
      const { start } = AudioBufferSourceNode.prototype;
      AudioBufferSourceNode.prototype.start = function(at, offset, duration) {
        start.apply(this, arguments);
        voices.push({ time: this.context.currentTime, at, offset, duration,
          loop: this.loop, bank: this.buffer.duration, state: this.context.state });
      };
    });
    const tap = sel => page.locator(sel).tap();
    const ready = async () => {
      await page.waitForFunction(() => document.querySelector('#scene canvas')?.width > 300);
      assert.equal(await page.isVisible('#scene-error'), false);
    };
    const count = () => page.evaluate(() => voices.length);
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await ready();
    console.error(engine.name(), 'ready', browser.version());
    assert.equal(await count(), 0);
    await tap('#menu-trigger');
    await page.locator('#sound').waitFor();
    await page.waitForTimeout(300);
    assert.ok(await count() > 0, 'first touch should unlock a menu tap');
    await page.locator('#sound').press('ArrowDown');
    await tap('#sound');
    const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('luodai.audio.v1')));
    assert.deepEqual(await saved(), { enabled: false, volume: 0.9 });
    await page.waitForFunction(() => navigator.serviceWorker?.controller);
    const cached = await page.evaluate(async path => (await (await caches.match(path)).arrayBuffer()).byteLength, file);
    assert.equal(cached, data.length);
    console.error(engine.name(), 'cached', cached);
    // WebKit's network emulation can abort before Service Worker dispatch.
    // Drop every socket at the origin instead. Chromium also disables networking.
    if (engine === chromium) await page.context().setOffline(true);
    server.closeAllConnections();
    await new Promise(r => server.close(r));
    await page.reload({ waitUntil: 'domcontentloaded' });
    await ready();
    assert.equal(await page.getAttribute('#sound-toggle', 'aria-pressed'), 'false');
    await tap('#menu-trigger');
    assert.equal(await count(), 0);
    await tap('#sound');
    assert.deepEqual(await saved(), { enabled: true, volume: 0.9 });
    await page.keyboard.press('Escape');
    await tap('#match-trigger');
    await tap('[data-mode="eight"]');
    await tap('[data-matchup="local"]');
    await tap('#match-apply');
    const gestures = await page.evaluate(() => voices.splice(0));
    console.error(engine.name(), 'gesture buffer durations', gestures.map(v => v.bank));
    assert.ok(gestures.length && gestures.every(v => Math.abs(v.bank - 3.6) < 0.001), 'offline gestures use the cached bank');
    await page.locator('#shoot').press('Enter');
    await page.waitForFunction(() => !document.querySelector('#replay-open').disabled);
    const live = await page.evaluate(() => voices.splice(0));
    console.error(engine.name(), 'shot buffer durations', [...new Set(live.map(v => v.bank))]);
    assert.ok(live.some(v => v.offset < 0.625));
    assert.ok(live.some(v => v.offset >= 0.625 && v.offset < 1.875));
    assert.ok(live.some(v => v.loop));
    assert.ok(live.every(v => v.state === 'running' && Math.abs(v.bank - 3.6) < 0.001));
    await tap('#replay-open');
    await page.waitForFunction(() => voices.some(v => v.offset >= 0.625 && v.offset < 1.875));
    await tap('#replay-play');
    await page.locator('#replay-time').evaluate(el => {
      el.value = '500'; el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const paused = await count();
    await page.waitForTimeout(150);
    assert.equal(await count(), paused);
    await tap('#replay-close');
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ engine: engine.name(), version: browser.version(),
      bank: file, cached, live: live.length, replay: paused, errors }));
  } finally {
    await browser.close();
    if (!server.listening) await new Promise(r => server.listen(Number(new URL(url).port), '127.0.0.1', r));
  }
}
try {
  for (const engine of [chromium, webkit]) {
    if (!process.argv[3] || process.argv[3] === engine.name()) await check(engine);
  }
} finally { server.closeAllConnections(); server.close(); }
