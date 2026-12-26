import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Game } from '../src/game.js';
import { PracticeSession } from '../src/practice.js';
import { DEFAULT_TABLE } from '../src/table.js';
import { ballColor } from '../src/ball-view.js';
import { matchChange } from '../src/match-setup.js';
import { aimAtNumber, aimFeedback, ballLocation, rackGuide, roomPower, shotPanel } from '../src/table-hud.js';

test('nine ball shows the whole rack in order and marks only the lowest live ball', () => {
  const game = new Game('nine');
  let guide = rackGuide(game);
  assert.deepEqual(guide.balls, [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.deepEqual(guide.targets, [1]);
  assert.match(guide.label, /先碰 1 号球/);
  game.match.isBreak = false;
  for (const ball of game.physics.balls) ball.pocketed = [1, 4, 7].includes(ball.id);
  guide = rackGuide(game);
  assert.deepEqual(guide.balls, [2, 3, 5, 6, 8, 9]);
  assert.deepEqual(guide.targets, [2]);
  assert.match(guide.label, /先碰 2 号球/);
  assert.equal(ballColor(1), ballColor(9));
  assert.notEqual(ballColor(1), ballColor(2));
});

test('open eight ball shows both groups, then just the active group and finally black', () => {
  const game = new Game('eight');
  let guide = rackGuide(game);
  assert.equal(guide.balls.length, 14);
  assert.ok(!guide.balls.includes(8));
  assert.match(guide.label, /开放/);
  game.match.groups = ['solids', 'stripes'];
  game.match.isBreak = false;
  game.match.turn = 1;
  game.physics.balls.find(ball => ball.id === 12).pocketed = true;
  guide = rackGuide(game);
  assert.deepEqual(guide.balls, [9, 10, 11, 13, 14, 15]);
  assert.match(guide.label, /花色/);
  for (const ball of game.physics.balls) if (ball.id >= 9) ball.pocketed = true;
  assert.deepEqual(rackGuide(game).balls, [8]);
  assert.match(rackGuide(game).label, /黑八/);
  game.match.winner = 1;
  assert.deepEqual(rackGuide(game).targets, []);
  assert.deepEqual(rackGuide(game).balls, []);
});

test('free ball guidance explains the foul without losing the legal targets', () => {
  const game = new Game('nine');
  game.match.finishShot({ firstHit: 2, pocketed: [], railBalls: [] }, game.physics.balls);
  const guide = rackGuide(game);
  assert.deepEqual(guide.targets, [1]);
  assert.match(guide.label, /未先碰合法目标球/);
});

test('aim feedback distinguishes projected contact and scratch from the required first ball', () => {
  const game = new Game('nine');
  const aim = { hit: 1 };
  assert.equal(aimFeedback(game, aim).warning, false);
  const prediction = { hit: 2, cuePocket: 0, bankPath: [] };
  const { label, warning } = aimFeedback(game, aim, prediction);
  assert.equal(warning, true);
  assert.match(label, /首碰 2 号球.*犯规.*母球预计落袋/);
  assert.equal(aimFeedback(game, { hit: null, reachable: false }).warning, true);
  assert.deepEqual(aimFeedback(game, null), { label: '', warning: false });
});

test('drills use the requested ball and free layouts allow any target', () => {
  const drill = new PracticeSession('bank', DEFAULT_TABLE);
  assert.equal(aimFeedback(drill.game, { hit: 4 }, null, drill).warning, true);
  const free = new PracticeSession('free', DEFAULT_TABLE);
  assert.ok(free.placeBall(8, { x: 0, z: 0 }));
  assert.equal(aimFeedback(free.game, { hit: 8 }, null, free).warning, false);
});

test('a mode, opponent, calibration or restart change protects a live rack', () => {
  const game = new Game('nine');
  const current = { mode: 'nine', matchup: 'computer', level: 'pro' };
  const eight = { ...current, mode: 'eight' };
  assert.equal(matchChange(game, current, eight), 'start');
  assert.ok(game.shoot(0.25));
  assert.equal(matchChange(game, current, eight), 'confirm');
  while (game.inShot) game.tick(0.1);
  for (const change of [eight, { matchup: 'local' }, { restart: true }, { table: {} }]) {
    assert.equal(matchChange(game, current, change), 'confirm');
  }
  assert.equal(matchChange(game, current, current), 'keep');
  assert.equal(matchChange(game, current, { ...current, level: 'club' }), 'keep');
  game.match.winner = 1;
  assert.equal(matchChange(game, current, eight), 'start');
});

test('shot controls explain placement, spectator turns and motion instead of suggesting a shot', () => {
  const game = new Game('nine');
  assert.equal(shotPanel(game).state, 'aim');
  assert.equal(shotPanel(game, { held: true }).state, 'charge');
  assert.equal(shotPanel(game, { placing: true }).label, '请摆白球');
  const waiting = shotPanel(game, { spectator: '等待球友' });
  assert.equal(waiting.label, '等待球友');
  assert.equal(waiting.state, 'watch');
  assert.ok(game.shoot(0.65));
  const moving = shotPanel(game);
  assert.equal(moving.state, 'moving');
  assert.doesNotMatch(moving.hint, /蓄力|上推/);
});

test('replay takes precedence over finished practice or a win and returns the right controls', () => {
  const game = new Game('eight');
  game.match.winner = 1;
  for (const options of [{ replay: true, review: true }, { replay: true, walk: true }, { replay: true }]) {
    assert.equal(shotPanel(game, options).state, 'replay');
    assert.equal(shotPanel(game, options).hidden, true);
  }
  assert.equal(shotPanel(game, { review: true }).state, 'review');
  assert.equal(shotPanel(game).state, 'finished');
  assert.equal(shotPanel(game).hidden, true);
  const free = new PracticeSession('free', DEFAULT_TABLE);
  assert.equal(shotPanel(free.game, { editing: true }).state, 'edit');
  assert.equal(shotPanel(free.game, { walk: true }).state, 'walk');
});

test('a guest sees the opponent stroke but uses their own power after a foul', () => {
  const game = new Game('nine');
  const ready = { round: 1, moving: false };
  const moving = { round: 1, moving: true };
  assert.equal(roomPower(game, null, ready, 52), 93);
  assert.equal(roomPower(game, ready, ready, 52), null, 'placing the opening ball keeps the chosen strength');
  assert.ok(game.shoot(0.05));
  assert.equal(roomPower(game, ready, moving, 52), 5);
  while (game.inShot) game.tick(0.1);
  assert.ok(game.match.ballInHand);
  assert.equal(roomPower(game, moving, ready, 52), 52);
  assert.equal(roomPower(game, moving, ready, 67), 67);
  assert.equal(roomPower(game, null, ready, 67), 67);
  assert.equal(roomPower(new Game('nine'), ready, { ...ready, round: 2 }, 67), 93);
});

test('aiming by number points at the center without shooting or bypassing a blocker', () => {
  const game = new Game('nine', DEFAULT_TABLE, undefined, [
    { id: 0, x: 0, z: 0 }, { id: 1, x: 0.8, z: -0.4 }, { id: 2, x: 0.4, z: -0.2 },
  ]);
  game.angle = 1;
  assert.equal(aimAtNumber(game, 2), false);
  assert.equal(aimAtNumber(game, 15), false);
  assert.equal(game.angle, 1);
  assert.equal(aimAtNumber(game, 1), true);
  assert.equal(game.angle, Math.atan2(-0.4, 0.8));
  assert.equal(game.inShot, false);
  assert.match(ballLocation(game, 1), /右上.*89 cm/);
  const feedback = aimFeedback(game, game.previewStroke(0.6));
  assert.equal(feedback.warning, true);
  assert.match(feedback.label, /首碰 2 号球/);
  game.match.ballInHand = true;
  assert.equal(aimAtNumber(game, 1), false);
  game.match.ballInHand = false;
  game.physics.balls[1].pocketed = true;
  assert.equal(aimAtNumber(game, 1), false);
  assert.equal(aimAtNumber(game, 2), true);
  assert.ok(game.shoot(0.5));
  assert.equal(aimAtNumber(game, 2), false);
});
