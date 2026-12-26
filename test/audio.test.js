import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Game } from '../src/game.js';
import { ImpactAudio } from '../src/impact-audio.js';

test('cue impact strength follows the launched ball from a feather touch to a break', () => {
  function strike(power, breaking) {
    const game = new Game('eight');
    game.match.isBreak = breaking;
    let strength;
    game.physics.onImpact = (kind, level) => { if (kind === 'cue') strength = level; };
    game.shoot(power);
    game.tick(0.25);
    game.tick(0.05);
    return strength;
  }
  assert.ok(strike(0.05, false) > 0 && strike(0.05, false) < 0.16);
  assert.ok(strike(0.75, true) > strike(0.75, false) + 0.12);
});

test('playback selects real takes by force and voices a tight rack as one impact', async t => {
  const played = [];
  const recording = { duration: 1.875 };
  const node = () => ({ connect(target) { this.target = target; return target; }, disconnect() {} });
  const param = () => ({ value: 0, setTargetAtTime() {} });
  const context = {
    currentTime: 2, sampleRate: 24_000, state: 'running', destination: node(),
    createGain: () => ({ ...node(), gain: param() }),
    createBiquadFilter: () => ({ ...node(), frequency: param(), Q: param() }),
    createDynamicsCompressor: () => ({ ...node(), threshold: param(), ratio: param(), knee: param(), attack: param(), release: param() }),
    createBuffer: () => ({ copyToChannel() {} }),
    decodeAudioData: async () => recording,
    createBufferSource: () => ({ ...node(), playbackRate: param(),
      start(at, offset, duration) { played.push({ source: this, at, offset, duration }); } }),
  };
  const old = globalThis.AudioContext;
  globalThis.AudioContext = class { constructor() { return context; } };
  t.after(() => { if (old) globalThis.AudioContext = old; else delete globalThis.AudioContext; });
  t.mock.method(globalThis, 'fetch', async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(0) }));
  const sound = new ImpactAudio();
  sound.unlock();
  await new Promise(resolve => setImmediate(resolve));
  sound.play('cue', 0.1, 0, 0);
  sound.play('cue', 1, 0, 0);
  assert.equal(played[0].source.buffer, recording);
  assert.ok(played[0].offset < played[1].offset);
  assert.ok(played[0].source.target.frequency.value < played[1].source.target.frequency.value);
  context.currentTime += 0.1;
  for (let i = 0; i < 18; i++) sound.play('ball', i === 0 ? 1 : 0.2, -0.15, 0.1 + i * 0.00015, 1);
  sound.play('ball', 0.28, 0.7, 0.104, 1.8);
  sound.play('ball', 0.45, -0.15, 0.13, 1);
  await new Promise(resolve => setTimeout(resolve, 90));
  assert.equal(played.length, 5);
  const [rack, distant, later] = played.slice(2);
  assert.ok(rack.offset >= 1.25);
  assert.ok(distant.offset >= 0.625 && distant.offset < 1.25);
  assert.ok(later.at - rack.at > 0.02);
});

test('the synthesized impact voices have distinct, bounded waveforms', async () => {
  const { impactSamples } = await import('../src/impact-audio.js');
  const rate = 24_000;
  const voices = ['cue', 'ball', 'rail', 'land', 'pocket'].map(kind => impactSamples(kind, rate, 0));
  assert.equal(new Set(voices.map(samples => samples.length)).size, 5);
  for (const samples of voices) {
    assert.equal(samples[0], 0);
    assert.ok(samples.some(value => Math.abs(value) > 0.1));
    assert.ok(samples.every(value => Number.isFinite(value) && Math.abs(value) <= 1));
    assert.ok(samples.slice(-32).every(value => Math.abs(value) < 0.005));
  }
  assert.notDeepEqual(voices[1], impactSamples('ball', rate, 1));
});

test('the rolling mix follows tabletop speed, distance and the camera side', async () => {
  const { rollingMix } = await import('../src/sound-space.js');
  const eye = { x: 0, y: 0.2, z: 0 };
  const right = { x: 0, z: 1 };
  const ball = { x: 0, z: 0.46, height: 0, vx: 1.5, vz: 0, pocketed: false };
  const nearby = rollingMix([ball], eye, right);
  const far = rollingMix([{ ...ball, x: 2.5 }], eye, right);
  assert.ok(nearby.gain > far.gain * 1.5);
  assert.ok(nearby.pan > 0.4);
  assert.ok(rollingMix([{ ...ball, z: -0.46 }], eye, right).pan < -0.4);
  const faster = rollingMix([{ ...ball, vx: 3 }], eye, right);
  assert.ok(faster.gain > nearby.gain);
  assert.ok(faster.cutoff > nearby.cutoff);
  assert.equal(rollingMix([{ ...ball, height: 0.05 }], eye, right).gain, 0);
  assert.equal(rollingMix([{ ...ball, vx: 0 }], eye, right).gain, 0);
});

test('the rolling sound can loop across its seam and a pocket has a second cabinet contact', async () => {
  const { impactSamples, rollingSamples } = await import('../src/impact-audio.js');
  const rate = 24_000;
  const roll = rollingSamples(rate);
  assert.ok(Math.abs(roll[0] - roll.at(-1)) < 0.06);
  assert.ok(roll.some(value => Math.abs(value) > 0.05));
  const pocket = impactSamples('pocket', rate, 1);
  const rms = (a, b) => Math.sqrt(pocket.slice(Math.floor(a * rate), Math.floor(b * rate))
    .reduce((sum, value) => sum + value * value, 0) / ((b - a) * rate));
  assert.ok(rms(0.165, 0.185) > rms(0.14, 0.155) * 1.4);
});
