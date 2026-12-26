import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Game } from '../src/game.js';
import { PracticeSession } from '../src/practice.js';
import { DEFAULT_TABLE, withTableResponse } from '../src/table.js';

function predict(game, { power, spin = 0, elevation = 0 }) {
  assert.equal(typeof game.traceGuide, 'function');
  const trace = game.traceGuide(power, spin, elevation);
  let result;
  do { result = trace.next(); } while (!result.done);
  return result.value;
}

function play(game, { power, spin = 0, elevation = 0 }) {
  assert.ok(game.shoot(power, spin, 0, elevation));
  while (game.inShot) game.tick(0.2);
  return game.lastReplay;
}

test('the position guide matches the live cue stop for different spin, pace and cloth', () => {
  const table = withTableResponse(DEFAULT_TABLE, { rolling: 0.16 });
  const stops = [];
  for (const stroke of [{ power: 0.43, spin: -0.7 }, { power: 0.32, spin: -0.12 }]) {
    const { game } = new PracticeSession('draw', table);
    const balls = structuredClone(game.physics.balls);
    const guide = predict(game, stroke);
    assert.deepEqual(game.physics.balls, balls);
    assert.equal(game.physics.moving, false);
    assert.equal(guide.hit, 1);
    assert.ok(guide.cuePath.length >= 2);
    const shot = play(game, stroke);
    const actual = shot.frames.at(-1).balls[0];
    assert.ok(Math.hypot(guide.stop.x - actual.x, guide.stop.z - actual.z) < 0.0001);
    stops.push(guide.stop.z);
  }
  assert.ok(Math.abs(stops[0] - stops[1]) > 0.1);
});

test('the bank guide turns at the cushion and reaches the pocket used in play', () => {
  const { game, drill } = new PracticeSession('bank', DEFAULT_TABLE);
  game.angle = drill.demo.angle;
  const guide = predict(game, drill.demo);
  assert.equal(guide.hit, 1);
  assert.ok(guide.bankPath.length > 2);
  assert.deepEqual(guide.bankPath[0], guide.objectPath.at(-1));
  assert.ok(guide.bankPath[0].z > 0.58);
  assert.ok(guide.bankPath.at(-1).z < -0.60);
  assert.equal(guide.objectPocket, play(game, drill.demo).events.pocketByBall[1]);
});

test('a scratch or missed target never produces an invented cue stop or bank', () => {
  const game = new Game('nine', DEFAULT_TABLE, undefined, [{ id: 0, x: 0, z: 0.3 }, { id: 1, x: 0.8, z: 0 }]);
  game.angle = Math.PI / 2;
  const guide = predict(game, { power: 0.45 });
  assert.equal(guide.hit, null);
  assert.equal(guide.stop, null);
  assert.equal(guide.cuePocket, 4);
  assert.deepEqual(guide.bankPath, []);
  assert.equal(play(game, { power: 0.45 }).events.pocketByBall[0], 4);
});
