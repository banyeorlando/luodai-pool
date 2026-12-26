import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DRILLS, PracticeSession, readPracticeProgress } from '../src/practice.js';
import { TABLES, withPocketMouths } from '../src/table.js';

function play(session, { angle, power, spin = 0, elevation = 0 }) {
  const { game } = session;
  game.angle = angle;
  assert.ok(game.shoot(power, spin, 0, elevation));
  session.rememberStroke(elevation);
  for (let i = 0; i < 100 && game.inShot; i++) game.tick(0.25);
  assert.equal(game.inShot, false);
  session.recordShot();
}

test('stop-shot feedback checks the white ball landing zone even after a pot', () => {
  const session = new PracticeSession('stop', TABLES.duya);
  play(session, { angle: Math.PI / 2, power: 0.31 });
  assert.deepEqual(session.game.physics.events.pocketed, [1]);
  assert.equal(session.result, 'retry');
  assert.match(session.feedback, /圈心/);
  assert.ok(session.game.lastReplay);

  session.restart();
  play(session, session.drill.demo);
  assert.equal(session.result, 'passed');
  assert.ok(Math.abs(session.game.cue.z - session.drill.zone.z) < session.drill.zone.radius);
});

test('the reference strokes finish the draw, bank, and obstacle drills with the live rules', () => {
  for (const name of ['draw', 'bank', 'jump']) {
    for (const table of Object.values(TABLES)) {
      const session = new PracticeSession(name, table);
      play(session, session.drill.demo);
      assert.equal(session.result, 'passed', `${name} on ${table.name}`);
      if (name === 'bank') assert.ok(session.game.physics.events.railBalls.includes(1));
      if (name === 'jump') assert.ok(session.game.physics.events.jumpOvers.includes(4));
    }
  }
});

test('the pocket-speed drill accepts a soft shot and rattles the same line out at break pace', () => {
  for (const table of Object.values(TABLES)) {
    const session = new PracticeSession('pocket', table);
    play(session, session.drill.demo);
    assert.equal(session.result, 'passed');
    assert.equal(session.game.physics.events.pocketByBall[1], 5);

    session.restart();
    play(session, { ...session.drill.demo, power: 0.85 });
    assert.equal(session.result, 'retry');
    assert.match(session.feedback, /袋角/);
    assert.equal(session.game.match.ballInHand, false);
    assert.deepEqual(session.game.physics.events.pocketed, []);
  }
  for (const mouth of [76, 105]) {
    const session = new PracticeSession('pocket', withPocketMouths(TABLES.duya, mouth, 90));
    play(session, session.drill.demo);
    assert.equal(session.result, 'passed');
  }
});

test('the position drill retains turn and advances consecutive objectives across four shots', () => {
  const session = new PracticeSession('position', TABLES.duya);
  const strokes = [
    { angle: 1.9424042939364123, power: 0.3886949750798014, spin: -0.72 },
    { angle: 3.007685925152892, power: 0.2828822453991463 },
    { angle: 0.2140290980852894, power: 0.6142360707402403 },
    { angle: -2.4749527908726976, power: 0.46412211864028524 },
  ];
  for (const [index, target] of [4, 5, 6, 9].entries()) {
    assert.equal(session.target, target);
    play(session, strokes[index]);
    assert.equal(session.progress, index + 1);
    assert.equal(session.result, index === 3 ? 'passed' : 'ready');
  }
});

test('the opening drill can repeat the same pack or explicitly change the pack', () => {
  const session = new PracticeSession('break', TABLES.duya, 68);
  const positions = () => session.game.physics.balls.map(({ id, x, z }) => [id, x, z]);
  const initial = positions();
  play(session, session.drill.demo);
  assert.equal(session.result, 'passed');
  session.restart();
  assert.deepEqual(positions(), initial);
  session.restart(69);
  assert.notDeepEqual(positions(), initial);
  assert.equal(session.game.match.isBreak, true);
});

test('practice progress reads valid entries and tolerates old or malformed values', () => {
  assert.deepEqual(readPracticeProgress('{"stop":true,"draw":false,"untrusted":true}'), { stop: true });
  assert.deepEqual(readPracticeProgress('oops'), {});
  assert.ok(DRILLS.length >= 5);
});

test('retrying the second position shot restores its own balls, parameters and target', () => {
  const session = new PracticeSession('position', TABLES.duya);
  play(session, { angle: 1.9424042939364123, power: 0.3886949750798014, spin: -0.72 });
  assert.equal(session.target, 5);
  const balls = structuredClone(session.game.physics.balls);
  const match = structuredClone(session.game.match);
  const stroke = { angle: 0.3, power: 0.32, spin: { x: 0.12, y: -0.3 }, elevation: 0.1 };
  play(session, stroke);
  assert.equal(typeof session.retryShot, 'function');
  assert.deepEqual(session.retryShot(), stroke);
  assert.equal(session.result, 'ready');
  assert.equal(session.target, 5);
  assert.deepEqual(structuredClone(session.game.match), match);
  for (const [index, ball] of session.game.physics.balls.entries()) {
    for (const key of ['id', 'x', 'z', 'pocketed', 'offTable', 'orientation']) {
      assert.deepEqual(ball[key], balls[index][key], key);
    }
  }
});

test('free practice places, moves and removes balls and repeats its custom layout', () => {
  const session = new PracticeSession('free', TABLES.duya);
  assert.ok(session.editing);
  assert.ok(session.placeBall(0, { x: 0, z: 0.19 }));
  assert.ok(session.placeBall(1, { x: 0, z: 0.45 }));
  assert.ok(session.placeBall(6, { x: 0.6, z: 0 }));
  assert.equal(session.placeBall(6, { x: 0, z: 0.45 }), false);
  assert.equal(session.placeBall(6, { x: 3, z: 0 }), false);
  assert.equal(session.placeBall(17, { x: 0.3, z: 0 }), false);
  assert.equal(session.removeBall(0), false);
  assert.ok(session.removeBall(6));
  assert.ok(session.startFreeShot());
  assert.equal(session.placeBall(2, { x: 0.3, z: 0 }), false);
  play(session, { angle: Math.PI / 2, power: 0.31, spin: -0.56 });
  assert.equal(session.result, 'review');
  assert.match(session.feedback, /1 号球/);
  assert.ok(session.retryShot());
  assert.equal(session.game.physics.balls.find(ball => ball.id === 1).pocketed, false);
  session.editLayout();
  assert.ok(session.removeBall(1));
  assert.equal(session.startFreeShot(), false);
  assert.ok(session.editing);
});

test('reopening the editor keeps a saved shape and recovers from an invalid one', () => {
  const session = new PracticeSession('free', TABLES.duya);
  session.placeBall(8, { x: 0.65, z: 0.22 });
  const saved = JSON.stringify(session.layout);
  const restored = new PracticeSession('free', TABLES.duya, 1, saved);
  assert.deepEqual(restored.layout, session.layout);
  for (const bad of ['bad json', '[{"id":0,"x":0,"z":0},{"id":7,"x":0,"z":0}]']) {
    const recovered = new PracticeSession('free', TABLES.duya, 1, bad);
    assert.deepEqual(recovered.layout.map(ball => ball.id), [0, 1]);
    assert.ok(recovered.startFreeShot());
  }
});
