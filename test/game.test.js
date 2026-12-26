import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Game } from '../src/game.js';

function settle(game) {
  for (let frame = 0; frame < 1_200 && game.inShot; frame++) game.tick(1 / 60);
  assert.equal(game.inShot, false, 'the shot settles');
}

test('opens both modes with a live rack and an aim towards the first ball', () => {
  for (const [mode, count] of [['eight', 16], ['nine', 10]]) {
    const game = new Game(mode);
    assert.equal(game.physics.balls.length, count);
    assert.ok(game.canShoot);
    assert.equal(game.physics.aim(game.angle).hit, 1);
  }
});

test('a missed break passes the turn and requires a legal cue ball placement', () => {
  const game = new Game('nine');
  assert.ok(game.aimAt({ x: game.cue.x, z: game.cue.z + 1 }));
  assert.ok(game.shoot(0.12));
  assert.equal(game.shoot(0.5), false);
  settle(game);
  assert.equal(game.match.turn, 1);
  assert.equal(game.match.ballInHand, true);
  assert.equal(game.shoot(0.5), false);
  const objectBall = game.physics.balls.find(ball => ball.id === 1);
  assert.equal(game.placeCue(objectBall), false);
  assert.equal(game.placeCue({ x: -0.63, z: 0 }), true);
  assert.ok(game.canShoot);
});

test('real physics awards a legal winning nine and locks the rack', () => {
  const game = new Game('nine');
  game.match.isBreak = false;
  for (const ball of game.physics.balls) {
    if (ball.id > 0 && ball.id < 9) ball.pocketed = true;
  }
  assert.ok(game.physics.placeBall(9, 0, 0.43));
  assert.ok(game.physics.placeBall(0, 0, 0.20));
  game.aimAt({ x: 0, z: 0.6 });
  assert.ok(game.shoot(0.36));
  settle(game);
  assert.equal(game.match.winner, 0);
  assert.equal(game.shoot(0.5), false);
});

test('the cue draws back before impact and launches the white ball only once', () => {
  const game = new Game('nine');
  const origin = { x: game.cue.x, z: game.cue.z };
  const strikes = [];
  game.physics.onImpact = (kind) => { if (kind === 'cue') strikes.push(kind); };

  assert.ok(game.shoot(0.5, -1));
  assert.equal(game.canAim, false);
  assert.equal(game.shoot(0.5), false);
  const initialGap = game.stroke.gap;
  game.tick(0.1);

  assert.equal(game.cue.x, origin.x);
  assert.equal(game.cue.z, origin.z);
  assert.equal(game.physics.moving, false);
  assert.deepEqual(game.stroke.spin, { x: 0, y: -1 });
  assert.ok(game.stroke.gap > initialGap);

  game.tick(0.18);
  assert.ok(game.cue.x > origin.x);
  assert.ok(game.stroke.gap < 0, 'cue follows through after impact');
  assert.deepEqual(strikes, ['cue']);
  assert.deepEqual(game.cameraAnchor, { ...origin, angle: 0 });

  game.tick(0.23);
  assert.equal(game.stroke, null);
  assert.deepEqual(strikes, ['cue']);
  settle(game);
  assert.equal(game.cameraAnchor, null);
});

test('a gentle stroke never follows through faster than the cue ball moves', () => {
  const game = new Game('eight');
  assert.ok(game.shoot(0.05));
  game.tick(0.2);
  game.tick(0.06);
  assert.ok(game.physics.moving);
  const advance = game.cue.x - game.cameraAnchor.x;
  assert.ok(advance > 0);
  assert.ok(game.stroke.gap >= -advance, 'the cue tip stays behind the ball surface');
});

test('automatic nine-ball aim finds the exposed edge when the lowest ball is partly blocked', () => {
  const game = new Game('nine');
  for (const ball of game.physics.balls) {
    if (![0, 1, 4].includes(ball.id)) ball.pocketed = true;
  }
  assert.ok(game.physics.placeBall(0, -0.60, 0));
  assert.ok(game.physics.placeBall(1, 0.30, 0));
  assert.ok(game.physics.placeBall(4, -0.24, 0.048));
  assert.equal(game.physics.aim(0).hit, 4, 'a center shot is blocked');

  game.aimAtTarget();

  assert.equal(game.physics.aim(game.angle).hit, 1);
});

test('both modes allow a legal opening position on or behind the head string', () => {
  for (const mode of ['eight', 'nine']) {
    const game = new Game(mode);
    const line = -game.table.length / 4;
    assert.equal(game.cue.x, line);
    assert.equal(game.placeBreakCue({ x: line + 0.01, z: 0 }), false);
    assert.equal(game.placeBreakCue({ x: -game.table.length / 2, z: 0 }), false);

    const chosen = { x: line - 0.15, z: 0.26 };
    assert.equal(game.canPlaceBreakCue(chosen), true);
    assert.ok(game.placeBreakCue(chosen));
    assert.deepEqual({ x: game.cue.x, z: game.cue.z }, chosen);
    assert.equal(game.physics.aim(game.angle).hit, 1);
    assert.ok(game.shoot(0.93));
    assert.equal(game.placeBreakCue({ x: line, z: 0 }), false);
    settle(game);
    assert.equal(game.placeBreakCue({ x: line, z: 0 }), false);
  }
});

test('an opening placement restriction does not apply to ordinary ball in hand', () => {
  const game = new Game('eight');
  game.match.isBreak = false;
  game.match.ballInHand = true;
  game.cue.pocketed = true;
  const point = { x: 0.3, z: 0 };
  assert.equal(game.placeBreakCue(point), false);
  assert.ok(game.placeCue(point));
  assert.ok(game.canShoot);
});

test('the final black can be shot and won directly without a pocket selection', () => {
  const game = new Game('eight');
  game.match.isBreak = false;
  game.match.groups = ['solids', 'stripes'];
  for (const ball of game.physics.balls) ball.pocketed = ball.id !== 0 && ball.id !== 8;
  assert.ok(game.physics.placeBall(0, 0, 0.20));
  assert.ok(game.physics.placeBall(8, 0, 0.43));
  game.aimAtTarget();
  assert.ok(game.shoot(0.36));
  settle(game);
  assert.equal(game.match.winner, 0);
  assert.deepEqual(game.physics.events.pocketed, [8]);
});
