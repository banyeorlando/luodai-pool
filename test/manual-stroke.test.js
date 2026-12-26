import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Game } from '../src/game.js';
import { ManualStroke } from '../src/manual-stroke.js';
import { powerFromCueSpeed } from '../src/physics.js';
import { replayFrame } from '../src/shot-replay.js';
import { REST_GAP } from '../src/shot-motion.js';
import { restoreRack, saveRack } from '../src/rack-save.js';

function swing(rate = 60, pixelsPerSecond = 440) {
  const gesture = new ManualStroke(250, 0);
  assert.equal(gesture.move(256, 25), null);
  assert.equal(gesture.active, false);
  assert.equal(gesture.move(310, 180), null);
  assert.ok(gesture.gap > REST_GAP + 0.10);
  assert.equal(gesture.armed, true);
  gesture.move(310, 450);
  let impact;
  for (let frame = 1; frame < 200 && !impact; frame++) {
    const elapsed = frame / rate;
    impact = gesture.move(310 - elapsed * pixelsPerSecond, 450 + elapsed * 1000);
  }
  return { gesture, impact };
}

test('a deliberate draw and push hits once, with the gap reaching the cue ball', () => {
  const { gesture, impact } = swing();
  assert.ok(impact.speed > 1);
  assert.ok(impact.points.some(({ gap }) => gap > 0.12));
  assert.deepEqual(impact.points[0], { time: 0, gap: REST_GAP });
  assert.equal(impact.points.at(-1).gap, 0);
  assert.equal(gesture.move(230, 2000), null);
});

test('the same push measures the same speed across pointer event rates', () => {
  const low = swing(30).impact;
  const high = swing(120).impact;
  assert.ok(Math.abs(low.speed - high.speed) < 0.015);
  assert.ok(swing(60, 1040).impact.speed > high.speed * 2);
});

test('repeated integer pixel positions at high pointer rates do not inflate a slow push', () => {
  const withPixels = rate => {
    const gesture = new ManualStroke(250, 0);
    gesture.move(306, 180);
    gesture.move(306, 550);
    for (let frame = 1; frame < rate; frame++) {
      const time = frame / rate;
      const contact = gesture.move(Math.round(306 - 120 * time), 550 + time * 1000);
      if (contact) return contact.speed;
    }
    return NaN;
  };
  assert.ok(Math.abs(withPixels(30) - withPixels(240)) < 0.075);
});

test('tapping, dragging upward first, and pushing too slowly do not fire a manual shot', () => {
  const gesture = new ManualStroke(250, 0);
  assert.equal(gesture.move(200, 150), null);
  assert.equal(gesture.active, false);
  gesture.move(305, 300);
  gesture.move(305, 650);
  for (let i = 1; i < 35; i++) assert.equal(gesture.move(305 - 3 * i, 650 + i * 100), null);
  assert.ok(gesture.gap > 0);
});

test('manual power accounts for cue speed and energy transferred to spin', () => {
  const flat = powerFromCueSpeed(2, 0);
  assert.ok(flat > 0.42 && flat < 0.56);
  assert.ok(powerFromCueSpeed(4, 0) > flat);
  assert.ok(powerFromCueSpeed(2, -0.9) < flat);
  assert.ok(powerFromCueSpeed(2, 0, true) < flat);
  assert.equal(powerFromCueSpeed(Number.NaN, 0), 0);
});

test('manual contact launches immediately and keeps the recorded motion through replay and resume', () => {
  const { impact } = swing();
  const source = new Game('nine');
  const events = [];
  source.physics.onImpact = (kind) => events.push(kind);
  const power = powerFromCueSpeed(impact.speed, 0, true);
  assert.ok(source.strike(power, 0, 0, impact));
  assert.equal(source.physics.moving, true);
  assert.equal(source.stroke.elapsed, source.stroke.impactAt);
  assert.deepEqual(events, ['cue']);
  const resumed = restoreRack(saveRack(source)).game;
  assert.equal(resumed.physics.moving, true);
  for (const game of [source, resumed]) {
    for (let i = 0; i < 160 && game.inShot; i++) game.tick(0.25);
    assert.equal(game.inShot, false);
  }
  const shot = source.lastReplay;
  assert.deepEqual(shot.frames, resumed.lastReplay.frames);
  const apex = shot.stroke.motion.points.reduce((best, point) => point.gap > best.gap ? point : best);
  assert.equal(replayFrame(shot, apex.time).stroke.gap, apex.gap);
  assert.equal(shot.stroke.motion.speed, impact.speed);
  assert.equal(events.filter(kind => kind === 'cue').length, 1);
});
