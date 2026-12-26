// Native Chromium Web Audio. The same seeded Game ticks drive both revisions.
import assert from 'node:assert/strict';
import { writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from './.browser/node_modules/playwright-core/index.mjs';
import { Game } from '../src/game.js';
import { soundPosition, rollingMix } from '../src/sound-space.js';
import { createRoomServer } from '../server/http.mjs';

const [baseline, output = 'bench/results/sound'] = process.argv.slice(2);
if (!baseline) throw Error('Supply path to the baseline worktree');
await mkdir(output, { recursive: true });
const sampleRate = 48_000;
const eye = { x: -0.94, y: 0.78, z: 0 }, right = { x: 0, z: 1 };
let seed = 2601236;
const game = new Game('eight', undefined, () => (seed = (Math.imul(seed,1664525) + 1013904223) >>> 0) / 2 ** 32);
const frames = [];
let frame;
game.physics.onImpact = (kind, strength, point, time) => {
  const { pan, distance } = soundPosition(point, eye, right);
  frame.actions.push([kind, strength, pan, time, distance]);
};
game.shoot(0.96);
for (let i = 0; i < 1500 && game.inShot; i++) {
  frame = { actions: [] };
  game.tick(1/120);
  if (!frames.length && frame.actions.length === 0) continue;
  frame.time = frames.length / 120;
  frame.roll = rollingMix(game.physics.balls, eye, right);
  frames.push(frame);
}
const contacts = frames.flatMap(f => f.actions);
assert.equal(contacts.length, 60);
assert.ok(contacts.some(([k]) => k === 'pocket'));
const scenes = {
  break: frames.filter(f => f.time < 3.42),
  detail: [
    ['cue', .42, -.3], ['ball', .55, .17], ['rail', .62, .7],
    ['land', .48, -.3], ['pocket', .82, .45], ['cue', .95, -.35],
    ['ball', .94, -.4], ['rail', .98, -.58], ['pocket', .93, .41],
  ].map(([kind, strength, pan], i) => {
    const time = i * .36;
    return { time, actions: [[kind, strength, pan, time, 0.62]] };
  }),
  stress: [{ time: 0, actions: [
    ...Array.from({ length: 100 }, () => ['rail', 1, -.8, 0, 0]),
    ['pocket', 1, .4, 0, 0], ['cue', 1, 0, 0, 0],
  ] }],
  multiPocket: [{ time: 0, actions: Array.from({ length: 10 }, () => ['pocket', 1, 0.83, 0, 0]) }],
  split: [{ time: 0, actions: [
    ...Array.from({ length: 30 }, (_, i) => ['ball', 1, i % 2 ? 0.16 : 0.68, 0, 0]),
    ['land', 1, 0.3, 0, 0],
  ] }],
  levels: [.1, .25, .5, .75, 1].map((strength, i) => ({
    time: i * .35, actions: [['cue', strength, 0, i * .35, 0]],
  })),
  marks: ['menu','turn','foul','win','loss'].map((mark, i) => ({ time: i * .46, mark, actions: [] })),
};
function wav(channels) {
  const size = channels[0].length * 4;
  const b = Buffer.alloc(44 + size);
  b.write('RIFF'); b.writeUInt32LE(36 + size, 4); b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(2, 22);
  b.writeUInt32LE(sampleRate, 24); b.writeUInt32LE(sampleRate * 4, 28);
  b.writeUInt16LE(4, 32); b.writeUInt16LE(16, 34); b.write('data', 36);
  b.writeUInt32LE(size, 40);
  for (let c = 0; c < 2; c++) {
    for (let i = 0; i < channels[c].length; i++) {
      const v = channels[c][i];
      b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(v * 32767))), 44 + 4 * i + c * 2);
    }
  }
  return b;
}
async function render({ scene, sampleRate, unlocks }) {
  const { ImpactAudio } = await import('/impact-audio.js');
  const Offline = window.OfflineAudioContext;
  let loaded;
  const decoded = new Promise(r => { loaded = r; });
  window.OfflineAudioContext = class extends Offline {
    async decodeAudioData(bytes) {
      const bank = await super.decodeAudioData(bytes);
      loaded(bank);
      return bank;
    }
  };
  const sound = new ImpactAudio();
  const bank = await decoded;
  await Promise.resolve();
  const duration = scene.at(-1).time + .6;
  const ctx = new Offline(2, Math.ceil(duration * sampleRate), sampleRate);
  let buffers = 0, bytes = 0, voices = 0, clock = 0;
  const mock = {
    get state() { return 'running'; },
    get currentTime() { return clock; },
    sampleRate, destination: ctx.destination,
    createBufferSource() {
      const source = ctx.createBufferSource();
      voices++;
      return source;
    },
    createBuffer(count, length, rate) {
      buffers++;
      bytes += count * length * 4;
      return ctx.createBuffer(count, length, rate);
    },
  };
  for (const method of ['createGain','createBiquadFilter','createStereoPanner','createDynamicsCompressor']) {
    mock[method] = ctx[method].bind(ctx);
  }
  window.AudioContext = class { constructor() { return mock; } };
  const laps = [];
  for (let i = 0; i < unlocks; i++) {
    const engine = i === 0 ? sound : new ImpactAudio();
    const t = performance.now();
    engine.unlock();
    laps.push(+(performance.now() - t).toFixed(3));
    if (i === 0) {
      mock.firstBytes = bytes;
      mock.firstBuffers = buffers;
    }
  }
  // Dispatch the normal short hold timer in audio time instead of wall time.
  const timers = new Map();
  let serial = 0;
  window.setTimeout = (fn, delay) => {
    timers.set(++serial, { fn, time: clock + delay * .001 });
    return serial;
  };
  window.clearTimeout = id => timers.delete(id);
  const dispatch = time => {
    for (const [id, timer] of timers) {
      if (timer.time > time) continue;
      timers.delete(id);
      clock = timer.time;
      timer.fn();
    }
    clock = time;
  };
  const submit = frame => {
    dispatch(frame.time);
    for (const args of frame.actions) sound.play(...args);
    if (frame.roll) sound.setRolling(frame.roll);
    if (frame.mark) sound.feedback(frame.mark);
  };
  // Suspend at each 120 Hz step so onended and voice limits see the elapsed
  // portion of this graph. Only the 128-frame render quantum is rounded.
  submit(scene[0]);
  let pause = scene.length > 1 && ctx.suspend(scene[1].time);
  const rendered = ctx.startRendering();
  for (let i = 1; i < scene.length; i++) {
    await pause;
    submit(scene[i]);
    if (i === scene.length - 1) {
      dispatch(scene[i].time + .05);
      if (scene[i].roll) sound.setRolling({ gain: 0, pan: 0, cutoff: 600 });
    } else {
      pause = ctx.suspend(scene[i+1].time);
    }
    await ctx.resume();
  }
  const stereo = await rendered;
  let peak = 0, clips = 0, energy = 0, tail = 0;
  const channels = [];
  for (let c = 0; c < 2; c++) {
    const samples = stereo.getChannelData(c);
    for (let i = 0; i < samples.length; i++) {
      const v = Math.abs(samples[i]);
      peak = Math.max(v, peak);
      clips += +(v >= 1);
      energy += v ** 2;
      if (i >= samples.length - .06 * sampleRate) tail += v ** 2;
    }
    let str = '';
    const bytes = new Uint8Array(samples.buffer);
    for (let i = 0; i < bytes.length; i += 8192) str += String.fromCharCode(...bytes.subarray(i,i+8192));
    channels.push(btoa(str));
  }
  const db = v => +Math.max(-120, 10 * Math.log10(v)).toFixed(2);
  return {
    channels, voices, duration: +duration.toFixed(3), peak: db(peak*peak), clips,
    rms: db(energy / (2 * stereo.length)), tail: db(tail / (.12 * sampleRate)),
    buffers: mock.firstBuffers, fallbackBytes: mock.firstBytes, bankBytes: bank.length * 4, laps,
  };
}

const browser = await chromium.launch({ channel: 'chrome', args: ['--mute-audio'] });
try {
  for (const [name, root] of [['before', baseline], ['after', '.']]) {
    if (process.argv.includes('--candidate') && name === 'before') continue;
    const server = createRoomServer({ assets: resolve(root, 'src') });
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    try {
      for (const [key, scene] of Object.entries(scenes)) {
        if (process.argv.includes('--stress') && !['stress','multiPocket','split'].includes(key)) continue;
        if (key === 'marks' && name === 'before') continue;
        const page = await browser.newPage();
        await page.goto('http://127.0.0.1:' + server.address().port + '/sound-space.js');
        const { channels, ...summary } = await page.evaluate(render, { scene, sampleRate, unlocks: key === 'break' ? 12 : 1 });
        const floats = channels.map(c => {
          const b = Buffer.from(c, 'base64');
          return new Float32Array(b.buffer, b.byteOffset, b.length / 4);
        });
        console.log(JSON.stringify({ name, key, ...summary }));
        await writeFile(resolve(output, name + '-' + key + '.wav'), wav(floats));
        if (name === 'after') {
          assert.equal(summary.clips, 0);
          assert.ok(summary.peak < -1 && summary.peak > -52);
          assert.ok(summary.tail <= -72);
          if (key === 'stress') assert.equal(summary.voices, 10);
        }
        await page.close();
      }
    } finally { server.closeAllConnections(); server.close(); }
  }
} finally { await browser.close(); }
