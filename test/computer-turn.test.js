import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ComputerTurn } from '../src/computer-turn.js';
import { planComputerShot } from '../src/computer.js';
import { Game } from '../src/game.js';
import { TABLES } from '../src/table.js';

function playUntil(turn, expected) {
  for (let frame = 0; frame < 180; frame++) {
    if (turn.update(1 / 60) === expected) return;
  }
  assert.fail('Computer never reached ' + expected);
}

test('the computer waits for its turn, then visibly aims and shoots once', () => {
  const game = new Game('nine');
  let planned = 0;
  const computer = new ComputerTurn(game, () => {
    planned++;
    return { angle: 0.25, power: 0.79, spin: { x: 0, y: 0 }, placement: null };
  });
  assert.equal(computer.update(1 / 60), null);
  assert.equal(planned, 0);

  game.match.turn = 1;
  assert.equal(computer.update(1 / 60), 'thinking');
  assert.equal(computer.plannedPower, null);
  assert.equal(game.inShot, false);
  playUntil(computer, 'aiming');
  assert.equal(planned, 1);
  assert.equal(computer.plannedPower, 0.79);
  const before = game.angle;
  for (let frame = 0; frame < 50; frame++) computer.update(1 / 60, { paused: true });
  assert.equal(game.angle, before);
  assert.equal(game.inShot, false);
  computer.update(0.1);
  assert.ok(game.angle > before && game.angle < 0.25);

  playUntil(computer, 'shot');
  assert.equal(computer.plannedPower, null);
  assert.equal(game.stroke.angle, 0.25);
  assert.equal(game.stroke.power, 0.79);
  assert.equal(computer.update(1 / 60), null);
  assert.equal(planned, 1);
});

test('a computer free ball and black are played through the rack rules', () => {
  const game = new Game('eight');
  game.match.turn = 1;
  game.match.isBreak = false;
  game.match.groups = ['stripes', 'solids'];
  game.match.ballInHand = true;
  for (const ball of game.physics.balls) ball.pocketed = ball.id !== 8;
  assert.ok(game.physics.placeBall(8, 0, 0.43));
  const computer = new ComputerTurn(game, () => ({
    angle: Math.PI / 2, power: 0.36, spin: 0, placement: { x: 0, z: 0.20 },
  }));

  playUntil(computer, 'aiming');
  assert.equal(game.match.ballInHand, false);
  assert.equal(game.cue.pocketed, false);
  playUntil(computer, 'shot');
  for (let frame = 0; frame < 600 && game.inShot; frame++) game.tick(1 / 60);
  assert.equal(game.match.winner, 1);
  assert.equal(computer.update(0.2), null);
});

test('the computer keeps rendering its thinking phase until a background plan arrives', async () => {
  const game = new Game('nine');
  game.match.turn = 1;
  let finish;
  let calls = 0;
  const computer = new ComputerTurn(game, () => {
    calls++;
    return new Promise(resolve => { finish = resolve; });
  });

  assert.equal(computer.update(1 / 60), 'thinking');
  for (let frames = 0; frames < 60; frames++) assert.equal(computer.update(1 / 60), null);
  assert.equal(calls, 1);
  assert.equal(game.inShot, false);

  finish({ angle: 0.12, power: 0.83, spin: 0, placement: null });
  await Promise.resolve();
  assert.equal(computer.update(1 / 60, { paused: true }), null);
  assert.equal(computer.update(1 / 60), 'aiming');
  playUntil(computer, 'shot');
  assert.equal(game.stroke.power, 0.83);
});

test('the computer can reposition on the opening line before its break', () => {
  const game = new Game('nine');
  game.match.turn = 1;
  const position = { x: -0.70, z: 0.24 };
  const computer = new ComputerTurn(game, () => ({
    angle: Math.atan2(-position.z, game.table.length / 4 - position.x),
    power: 0.93, spin: 0, placement: position,
  }));
  playUntil(computer, 'aiming');
  assert.equal(game.cue.x, position.x);
  assert.equal(game.cue.z, position.z);
  assert.equal(game.match.isBreak, true);

  playUntil(computer, 'shot');
  for (let frame = 0; frame < 600 && game.inShot; frame++) game.tick(1 / 60);
  assert.equal(game.physics.events.firstHit, 1);
  assert.equal(game.match.ballInHand, false);
});

test('a legal pot carries the winning line forward until the turn changes', () => {
  const game = new Game('nine');
  game.match.turn = 1;
  game.match.isBreak = false;
  for (const ball of game.physics.balls) ball.pocketed = ![0, 1, 9].includes(ball.id);
  assert.ok(game.physics.placeBall(1, 0, 0.43));
  assert.ok(game.physics.placeBall(0, 0, 0.20));
  const line = [{ from: 'after 1', to: 'finished', shot: { angle: 0.4, power: 0.37 } }];
  const calls = [];
  const computer = new ComputerTurn(game, (rack, continued) => {
    calls.push(continued);
    return { angle: Math.PI / 2, power: 0.36, spin: 0, placement: null, continuation: line };
  });

  playUntil(computer, 'shot');
  for (let frame = 0; frame < 600 && game.inShot; frame++) game.tick(1 / 60);
  assert.equal(game.match.turn, 1);
  assert.deepEqual(game.physics.events.pocketed, [1]);
  playUntil(computer, 'aiming');
  assert.deepEqual(calls, [[], line]);

  game.match.turn = 0;
  computer.update(1 / 60);
  game.match.turn = 1;
  playUntil(computer, 'aiming');
  assert.deepEqual(calls, [[], line, []]);
});

test('the expert starts a crowded eight-ball clearance with a pot that tolerates small stroke errors', (t) => {
  t.mock.method(performance, 'now', () => 0);
  const balls = [
    [0, 0.419998627, -0.179173358], [1, 1.184030651, 0.376093930], [11, 0.310730342, 0.426102116],
    [9, 0.400702959, -0.564677404], [8, 0.478645544, 0.494668426], [3, 0.369990031, 0.564133142],
    [7, 0.914397657, 0.146669794], [4, 0.702809210, 0.455802501], [12, 1.079183420, -0.489263811],
    [13, 1.190944654, -0.209997416], [5, 1.187198937, 0.030839740], [6, 1.163934808, 0.152091006],
  ].map(([id, x, z]) => ({ id, x, z }));
  function rack() {
    const game = new Game('eight', TABLES.duya, undefined, balls);
    game.match.turn = 1;
    game.match.groups = ['solids', 'stripes'];
    return game;
  }
  const plan = planComputerShot(rack(), () => 0.5, 'pro');
  for (const [degrees, pace] of [[0, 1], [-0.1, 0.97], [0.1, 1.03]]) {
    const game = rack();
    const computer = new ComputerTurn(game, () => ({ ...plan, angle: plan.angle + degrees * Math.PI / 180,
      power: plan.power * pace }));
    playUntil(computer, 'shot');
    for (let frame = 0; frame < 1_200 && game.inShot; frame++) game.tick(1 / 60);
    assert.equal(game.inShot, false);
    assert.equal(game.match.turn, 1);
    assert.equal(game.match.ballInHand, false);
    assert.ok(game.physics.events.pocketed.some(id => [9, 11, 12, 13].includes(id)));
  }
});
