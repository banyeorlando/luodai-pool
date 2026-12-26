import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { ImpactAudio } from '../src/impact-audio.js';
import * as audio from '../src/impact-audio.js';

function harness(t, { state = 'running', fail = false, storage = new Map() } = {}) {
  const played = [], buffers = [], gains = [];
  const node = () => ({ connect(next) { this.next = next; return next; }, disconnect() {} });
  const param = () => ({ value: 0, setTargetAtTime(x) { this.value = x; } });
  const bank = { duration: 3.6 };
  let contexts = 0, loads = 0;
  const context = {
    currentTime: 2, state, sampleRate: 48_000, destination: node(),
    createGain() { const gain = param(); gains.push(gain); return { ...node(), gain }; },
    createStereoPanner: () => ({ ...node(), pan: param() }),
    createBiquadFilter: () => ({ ...node(), frequency: param(), Q: param() }),
    createDynamicsCompressor: () => ({ ...node(), threshold: param(), knee: param(), ratio: param(), attack: param(), release: param() }),
    createBuffer(channels, length, rate) {
      buffers.push(length);
      return { duration: length / rate, copyToChannel() {} };
    },
    async decodeAudioData() { if (fail) throw Error('bad data'); return bank; },
    async resume() { context.state = 'running'; },
    createBufferSource: () => ({ ...node(), playbackRate: param(),
      start(at, offset, duration) { played.push({ node: this, at, offset, duration }); },
      stop() { this.stopped = true; this.onended?.(); },
    }),
  };
  const old = Object.getOwnPropertyDescriptors(globalThis);
  Object.defineProperties(globalThis, {
    AudioContext: { configurable: true, value: class { constructor() { contexts++; return context; } } },
    localStorage: { configurable: true, value: {
      getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value),
    } },
  });
  t.after(() => {
    for (const key of ['AudioContext', 'localStorage']) {
      if (old[key]) Object.defineProperty(globalThis, key, old[key]);
      else delete globalThis[key];
    }
  });
  t.mock.method(globalThis, 'fetch', async () => {
    loads++;
    return { ok: true, arrayBuffer: async () => new ArrayBuffer(10) };
  });
  return { sound: new ImpactAudio(), bank, context, played, buffers, gains,
    counts: () => [contexts, loads] };
}
const settled = () => new Promise(resolve => setImmediate(resolve));
const afterGroup = () => new Promise(resolve => setTimeout(resolve, 50));
const roll = { gain: 0.1, pan: -0.3, cutoff: 820 };

test('one unlock decodes once, builds no synthetic buffers and varies real cushions by take', async t => {
  const { sound, counts, bank, played, buffers } = harness(t);
  sound.unlock(); sound.unlock(); await settled();
  assert.deepEqual(counts(), [1, 1]);
  assert.equal(buffers.length, 0);
  for (const kind of ['rail', 'rail', 'land', 'pocket']) sound.play(kind, 0.55, -0.6, 0, 1);
  sound.setRolling(roll);
  assert.equal(played.length, 5);
  assert.ok(played.every(p => p.node.buffer === bank));
  assert.notEqual(played[0].offset, played[1].offset);
  assert.equal(played[0].node.next.next.next.pan.value, -0.6);
  assert.ok(played[3].duration > 0.2);
  assert.equal(played[4].node.loopStart, played[4].offset);
  assert.equal(played[4].node.loopEnd, bank.duration);
  assert.ok(played[4].offset > 2.9);
});

test('mute cancels scheduled hits and rolling, remembers volume independently, and never opens a muted context', async t => {
  const { sound, played, gains, counts } = harness(t);
  sound.volume = 0.45;
  sound.unlock(); await settled();
  assert.equal(gains[0].value, 0.45);
  sound.play('cue', 1, 0, 0);
  sound.setRolling(roll);
  sound.play('ball', 1, 0, 0);
  sound.enabled = false;
  const next = new ImpactAudio();
  assert.equal(next.enabled, false);
  assert.equal(next.volume, 0.45);
  next.unlock();
  assert.deepEqual(counts(), [1, 1]);
  sound.enabled = true;
  await afterGroup();
  assert.equal(played.length, 2);
  assert.ok(played.every(p => p.node.stopped));
  sound.volume = 0;
  sound.play('cue', 1, 0, 0);
  sound.feedback('menu');
  assert.equal(played.length, 2);
  sound.volume = 4;
  sound.volume = NaN;
  assert.equal(sound.volume, 1);
});

test('blocked storage, rejected resume, bad bytes and missing panners leave play functional', async t => {
  const denied = () => { throw Error('private'); };
  const { sound, context, played, buffers } = harness(t, {
    storage: { get: denied, set: denied }, fail: true, state: 'suspended',
  });
  sound.volume = 0.6;
  context.createStereoPanner = undefined;
  context.resume = async () => { throw Error('policy'); };
  sound.unlock(); sound.play('cue', 1, 0, 0); await settled();
  assert.equal(played.length, 0);
  context.resume = async () => { context.state = 'running'; };
  sound.unlock(); await settled();
  assert.equal(played.length, 0);
  sound.play('pocket', 0.8, 0, 0);
  assert.equal(played.length, 1);
  assert.equal(buffers.length, 1);
  sound.setRolling(roll);
  assert.equal(buffers.length, 2);
  sound.stop();
  assert.ok(played.every(p => p.node.stopped));
});

test('the first gesture survives async resume once, with no delayed cue after cancellation', async t => {
  const { sound, context, played } = harness(t, { state: 'suspended' });
  context.resume = async () => { await settled(); context.state = 'running'; };
  sound.unlock(); sound.play('cue', 0.8, 0, 0);
  await settled(); await settled();
  assert.equal(played.length, 1);
  context.state = 'suspended';
  sound.unlock(); sound.play('cue', 0.6, 0, 0); sound.stop();
  await settled(); await settled();
  assert.equal(played.length, 1);
});

test('dense hits reserve voices for pocket and cue, reject invalid inputs and release on end', async t => {
  const { sound, played } = harness(t);
  sound.unlock(); await settled();
  sound.play('missing', 1, 0, 0);
  sound.play('rail', NaN, 0, 0);
  sound.play('land', 1, Infinity, 0);
  sound.play('cue', 1, 0, 0, 0, 0);
  assert.equal(played.length, 0);
  for (let i = 0; i < 100; i++) sound.play('rail', 1, 0.8, 0);
  const n = played.length;
  assert.ok(n > 0 && n <= 8);
  sound.play('pocket', 1, 0, 0);
  sound.play('cue', 1, 0, 0);
  assert.equal(played.length, n + 2);
  for (const p of played) p.node.onended();
  sound.play('rail', 1, 0, 0);
  assert.equal(played.length, n + 3);
});

test('replay rate preserves the 4 ms break group, seeking discards queued contacts and resets variation', async t => {
  const { sound, played } = harness(t);
  sound.unlock(); await settled();
  for (const time of [0, 0.003, 0.007]) sound.play('ball', 0.5, 0, time, 1, 0.5);
  await afterGroup();
  assert.equal(played.length, 1);
  assert.ok(played[0].offset >= 1.25 && played[0].offset < 1.875);
  sound.play('ball', 0.8, 0.8, 0.01, 1, 0.5);
  sound.stop();
  await afterGroup();
  assert.equal(played.length, 1);
  sound.play('cue', 1, 0, 0);
  sound.stop(); sound.play('cue', 1, 0, 0);
  assert.equal(played[1].offset, played[2].offset);
});

test('only changes of turn, foul or result have one relevant verdict, independent of shot sounds', async t => {
  const match = { winner: null, ballInHand: false, turn: 0 };
  assert.equal(audio.shotFeedback(match, 0), null);
  match.turn = 1;
  assert.equal(audio.shotFeedback(match, 0), 'turn');
  match.ballInHand = true;
  assert.equal(audio.shotFeedback(match, 0), 'foul');
  match.winner = 1;
  assert.equal(audio.shotFeedback(match, 0), 'win');
  assert.equal(audio.shotFeedback(match, 0, 0), 'loss');
  assert.equal(audio.shotFeedback(match, 0, 1), 'win');
  const { sound, played, context } = harness(t);
  sound.unlock(); await settled();
  for (const kind of ['turn','foul','win','loss','menu']) {
    context.currentTime += 1;
    const before = played.length;
    sound.feedback(kind); sound.feedback(kind);
    const delta = played.length - before;
    assert.equal(delta, ['foul', 'win'].includes(kind) ? 2 : 1);
  }
});

test('the single offline PCM bank has bounded, cleanly cut takes and a seamless cloth loop', async () => {
  const data = await readFile(new URL('../src/assets/table-impacts.wav', import.meta.url));
  assert.equal(data.toString('ascii', 0, 4), 'RIFF');
  assert.equal(data.readUInt16LE(22), 1);
  assert.equal(data.readUInt16LE(34), 16);
  const hz = data.readUInt32LE(24);
  assert.equal(hz, 24_000);
  assert.equal(data.length, 44 + 3.6 * hz * 2);
  let start = 44;
  for (const [count, duration] of [[15,125], [3,100], [2,85], [2,250], [2,65], [1,625]]) {
    for (let k = 0; k < count; k++) {
      const end = start + duration * hz / 500;
      const samples = [];
      for (let i = start; i < end; i += 2) samples.push(Math.abs(data.readInt16LE(i)));
      const peak = Math.max(...samples);
      assert.ok(peak > 2000 && peak < 30_000);
      if (duration !== 625) {
        assert.equal(samples[0], 0);
        assert.ok(Math.max(...samples.slice(-24)) < 45);
      } else {
        assert.ok(Math.abs(data.readInt16LE(start) - data.readInt16LE(end - 2)) < 150);
      }
      start = end;
    }
  }
  assert.equal(start, data.length);
});
test('offline muted boot pre-decodes silently so the first unmute uses the bank', async t => {
  const storage = new Map([['luodai.audio.v1', '{"enabled":false,"volume":0.7}']]);
  const { context, counts, played, bank } = harness(t, { storage });
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'OfflineAudioContext');
  globalThis.OfflineAudioContext = class { constructor() { return context; } };
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, 'OfflineAudioContext', descriptor);
    else delete globalThis.OfflineAudioContext;
  });
  const muted = new ImpactAudio();
  muted.unlock();
  await settled();
  assert.deepEqual(counts(), [0, 1]);
  assert.equal(played.length, 0);
  muted.enabled = true;
  muted.unlock();
  muted.feedback('menu');
  assert.equal(played[0].node.buffer, bank);
  assert.deepEqual(counts(), [1, 1]);
});

test('same-frame pockets share headroom and cannot consume the final cue slot', async t => {
  const { sound, played } = harness(t);
  sound.unlock(); await settled();
  for (let i = 0; i < 16; i++) sound.play('pocket', 1, 0, 0);
  const n = played.length;
  assert.ok(n <= 9);
  assert.ok(played.at(-1).node.next.next.gain.value < played[0].node.next.next.gain.value / 2);
  sound.play('cue', 1, 0, 0);
  assert.equal(played.length, n + 1);
  assert.ok(played.at(-1).offset < 0.625);
});

test('missing audio output and aborted network do not break the game', async t => {
  const { sound, played, context } = harness(t);
  const output = Object.getOwnPropertyDescriptor(globalThis, 'AudioContext');
  Object.defineProperty(globalThis, 'AudioContext', { configurable: true, value: undefined });
  sound.unlock(); sound.play('cue', 0.5, 0, 0); sound.feedback('turn');
  assert.equal(played.length, 0);
  Object.defineProperty(globalThis, 'AudioContext', output);
  globalThis.fetch.mock.mockImplementation(async () => { throw Error('offline'); });
  sound.unlock(); await settled();
  for (const kind of ['cue', 'rail', 'land', 'pocket', 'ball']) sound.play(kind, 0.7, 0, 0);
  await afterGroup();
  assert.equal(played.length, 5);
  context.state = 'closed';
  sound.unlock();
  assert.ok(played.every(p => p.node.stopped));
});
