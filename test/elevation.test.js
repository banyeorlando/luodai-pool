import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Game } from '../src/game.js';
import { Physics } from '../src/physics.js';
import { rackBalls } from '../src/rules.js';
import { TABLES } from '../src/table.js';

const cue = (x, z = 0) => ({ id: 0, x, z });
const pitch = 0.72;

function settle(physics, dt = 1 / 60) {
  for (let i = 0; i * dt < 20 && physics.moving; i++) physics.advance(dt);
  assert.equal(physics.moving, false);
}

test('a raised stroke clears a blocking sphere and previews the actual first hit', () => {
  const layout = [cue(-0.62), { id: 4, x: -0.25, z: 0 }, { id: 1, x: 0.15, z: 0 }];
  const positions = [1 / 30, 1 / 120].map(dt => {
    const physics = new Physics(layout);
    assert.equal(physics.aim(0).hit, 4);
    const guide = physics.aim(0, { power: 0.7, pitch });
    assert.equal(guide.hit, 1);
    assert.ok(guide.path.some(({ height }) => height > 2 * physics.radius));
    assert.ok(physics.shoot(0, 0.7, 0, { pitch }));
    settle(physics, dt);
    assert.equal(physics.events.firstHit, 1);
    assert.equal(physics.balls[1].x, layout[1].x);
    assert.equal(physics.cue.height, 0);
    return physics.balls.map(({ x, z, height }) => [x, z, height]);
  });
  for (const [index, [x, z, height]] of positions[0].entries()) {
    assert.ok(Math.hypot(x - positions[1][index][0], z - positions[1][index][1]) < 1e-6);
    assert.equal(height, positions[1][index][2]);
  }
});

test('an airborne ball that clears the rail is off the table, not pocketed', () => {
  const physics = new Physics([cue(0.96)]);
  assert.ok(physics.shoot(0, 0.89, 0, { pitch }));
  settle(physics);
  assert.deepEqual(physics.events.offTable, [0]);
  assert.deepEqual(physics.events.pocketed, []);
  assert.equal(physics.events.pocketByBall[0], undefined);
  assert.ok(physics.placeBall(0, 0, 0));
  assert.equal(physics.cue.offTable, false);
  assert.equal(physics.cue.height, 0);
});

test('side spin on an elevated cue produces a curve back towards the struck side', () => {
  const physics = new Physics([cue(-0.64)]);
  const spin = { x: 0.86, y: 0 };
  const guide = physics.aim(0, { power: 0.5, spin, pitch: 0.19 });
  assert.ok(guide.path.some(({ z }) => z < -0.001));
  assert.ok(guide.path.some(({ z }) => z > 0.025));
  assert.ok(physics.shoot(0, 0.5, spin, { pitch: 0.19 }));
  for (let i = 0; i < 128; i++) physics.advance(1 / 480);
  assert.ok(physics.cue.vz > 0.03);
  settle(physics);
});

test('the angle of a raised Game stroke reaches the live solver after the backswing', () => {
  const game = new Game('nine');
  game.match.isBreak = false;
  const preview = game.previewStroke(0.7, 0, pitch);
  assert.ok(preview.path.some(({ height }) => height > 0.05));
  assert.ok(game.shoot(0.7, 0, 0, pitch));
  assert.ok(game.stroke.pitch >= pitch);
  game.tick(0.22);
  assert.equal(game.cue.height, 0);
  game.tick(0.14);
  assert.ok(game.cue.height > 0.03);
});

test('a low strike that jumps a blocker is a foul in eight-ball', () => {
  const game = new Game('eight');
  game.match.isBreak = false;
  for (const ball of game.physics.balls) ball.pocketed = ![0, 1, 4].includes(ball.id);
  assert.ok(game.physics.placeBall(0, -0.96, 0));
  assert.ok(game.physics.placeBall(4, -0.41, 0));
  assert.ok(game.physics.placeBall(1, 0.42, 0));
  game.angle = 0;
  assert.equal(game.previewStroke(0.94, -1, 0.41).illegalJump, true);
  assert.ok(game.shoot(0.94, -1, 0, 0.41));
  for (let frame = 0; frame < 1_200 && game.inShot; frame++) game.tick(1 / 60);
  assert.equal(game.inShot, false);
  assert.equal(game.physics.events.firstHit, 1);
  assert.equal(game.physics.events.illegalJump, true);
  assert.equal(game.match.ballInHand, true);
  assert.match(game.match.message, /跳球击点低于白球中心/);
});

test('a grazing hit into a packed group settles when only numerical contact remains', () => {
  let seed = 1_094_148_493;
  const random = () => ((seed = Math.imul(seed, 1_664_525) + 1_013_904_223 >>> 0) / 2 ** 32);
  const table = TABLES.duya;
  const physics = new Physics(rackBalls('eight', table, random), table);
  assert.ok(physics.placeBall(0, -1.0492151948809623, 0.28261580977588896));
  assert.ok(physics.shoot(5.145889485146458, 0.6553816125448794, {
    x: 0.6094668596051633, y: -0.7033797698095441,
  }, { pitch: 0.41216160996584217 }));
  settle(physics, 0.25);
  assert.equal(physics.events.firstHit, 10);
  assert.ok(physics.shotTime < 6);
});
