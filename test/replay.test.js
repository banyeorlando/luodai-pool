import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Game } from '../src/game.js';
import { ReplayPlayback, replayFrame } from '../src/shot-replay.js';

function pocketRack() {
  const game = new Game('nine');
  game.match.isBreak = false;
  for (const ball of game.physics.balls) ball.pocketed = ![0, 9].includes(ball.id);
  assert.ok(game.physics.placeBall(0, 0, 0.2));
  assert.ok(game.physics.placeBall(9, 0, 0.43));
  game.angle = Math.PI / 2;
  return game;
}

function shootAndSettle(game, dt = 1 / 60) {
  assert.ok(game.shoot(0.36));
  for (let i = 0; i * dt < 16 && game.inShot; i++) game.tick(dt);
  assert.equal(game.inShot, false);
  assert.equal(game.match.winner, 0);
  return game.lastReplay;
}

test('a completed stroke records the backswing, first contact, pocket, and readouts', () => {
  const game = pocketRack();
  const replay = shootAndSettle(game);
  assert.equal(replay.player, 0);
  assert.equal(replay.angle, Math.PI / 2);
  assert.ok(replay.metrics.launchSpeed > 1.5);
  assert.ok(replay.metrics.distance > 0.17);
  assert.equal(replay.firstContact.id, 9);
  assert.ok(replay.firstContact.time > replay.impactAt);
  assert.deepEqual(replay.events.pocketed, [9]);
  assert.ok(replay.pocketTimes[9] > replay.firstContact.time);
  assert.ok(replay.impacts.some(event => event.kind === 'cue' && event.time === replay.impactAt));
  const first = replayFrame(replay, 0);
  const before = replayFrame(replay, replay.impactAt * 0.6);
  assert.equal(first.balls[0].z, 0.2);
  assert.ok(before.stroke.gap > first.stroke.gap);
  assert.equal(before.balls[0].z, first.balls[0].z);
  assert.equal(replayFrame(replay, replay.duration).balls.find(ball => ball.id === 9).pocketed, true);
});

test('scrubbing across a pot uses the actual recorded pocket time and preserves the live game', () => {
  const game = pocketRack();
  const replay = shootAndSettle(game);
  const live = JSON.stringify({ balls: game.physics.balls, match: game.match });
  const sample = elapsed => replayFrame(replay, elapsed).balls.find(ball => ball.id === 9);
  const dropTime = replay.pocketTimes[9];
  assert.equal(replay.events.pocketByBall[9], 4);
  assert.equal(sample(dropTime).pocketed, true);
  assert.equal(sample(dropTime - 0.04).pocketed, false);
  assert.ok(sample(dropTime - 0.04).height < 0);
  assert.ok(sample(dropTime - 0.001).height < sample(dropTime - 0.04).height);
  assert.equal(JSON.stringify({ balls: game.physics.balls, match: game.match }), live);
});

test('recorded motion does not depend on how fast the live screen renders', () => {
  const one = shootAndSettle(pocketRack(), 1 / 30);
  const two = shootAndSettle(pocketRack(), 1 / 120);
  assert.deepEqual(one.frames, two.frames);
  assert.deepEqual(one.pocketTimes, two.pocketTimes);
  assert.equal(one.duration, two.duration);
});

test('slow motion advances shot time at the selected rate and scrubbing skips earlier sounds', () => {
  const shot = shootAndSettle(pocketRack());
  const playback = new ReplayPlayback(shot, 0.25);
  const startup = playback.tick(0.2);
  assert.equal(playback.time, 0.05);
  assert.deepEqual(startup, []);
  playback.seek(shot.firstContact.time + 0.01);
  assert.deepEqual(playback.tick(0.015), []);
  const sounds = playback.tick(shot.duration * 5);
  assert.ok(sounds.some(event => event.kind === 'pocket'));
  assert.ok(sounds.every(event => event.time > shot.firstContact.time));
  assert.equal(playback.time, shot.duration);
  assert.equal(playback.playing, false);
});
