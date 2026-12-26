import assert from 'node:assert/strict';
import test from 'node:test';
import { Match, rackBalls } from '../src/rules.js';
import { DEFAULT_TABLE } from '../src/table.js';

function takeShot(match, balls, outcome) {
  const events = {
    firstHit: null,
    pocketed: [],
    offTable: [],
    pocketByBall: {},
    railAfterContact: false,
    railBalls: [],
    ...outcome,
  };
  for (const ball of balls) {
    if (events.pocketed.includes(ball.id) || events.offTable.includes(ball.id)) ball.pocketed = true;
  }
  const result = match.finishShot(events, balls);
  for (const ball of balls) {
    if (result.respot.includes(ball.id)) ball.pocketed = false;
  }
  return result;
}

test('driving the eight off the table after the break loses the rack', () => {
  const { match, balls } = start('eight');
  match.isBreak = false;
  takeShot(match, balls, { firstHit: 1, offTable: [8] });
  assert.equal(match.winner, 1);
  assert.match(match.message, /8 号球飞出台/);
});

test('nine returns to the foot spot when driven off the table', () => {
  const { match, balls } = start('nine');
  match.isBreak = false;
  const result = takeShot(match, balls, { firstHit: 1, offTable: [9] });
  assert.deepEqual(result.respot, [9]);
  assert.equal(match.winner, null);
  assert.equal(match.turn, 1);
  assert.equal(match.ballInHand, true);
});

test('an off-table cue ball gives the incoming player ball-in-hand', () => {
  const { match, balls } = start('eight');
  match.isBreak = false;
  takeShot(match, balls, { firstHit: 1, pocketed: [1], offTable: [0] });
  assert.equal(match.turn, 1);
  assert.equal(match.ballInHand, true);
  assert.match(match.message, /白球飞出台/);
  assert.deepEqual(match.groups, [null, null]);
});

function start(mode) {
  return { match: new Match(mode), balls: rackBalls(mode) };
}

for (const [mode, count, moneyBall] of [['eight', 15, 8], ['nine', 9, 9]]) {
  test(`${mode} racks all required balls without overlap`, () => {
    const { balls } = start(mode);
    const white = balls.find(({ id }) => id === 0);
    const head = balls.find(({ id }) => id === 1);
    const center = balls.find(({ id }) => id === moneyBall);

    assert.deepEqual([...new Set(balls.map(({ id }) => id))].sort((a, b) => a - b),
      Array.from({ length: count + 1 }, (_, position) => position));
    assert.ok(white.x < 0 && white.z === 0);
    assert.ok(head.x > 0 && head.z === 0);
    assert.ok(center.x > head.x && center.z === 0);
    for (const a of balls) {
      for (const b of balls) {
        if (a.id === b.id) continue;
        assert.ok(Math.hypot(a.x - b.x, a.z - b.z) >= 0.05715 - 1e-8);
      }
    }
  });

  test(`${mode} requires four different object balls to reach a rail on a dry break`, () => {
    const { match, balls } = start(mode);
    takeShot(match, balls, {
      firstHit: 1,
      railAfterContact: true,
      railBalls: [0, 1, 1, 2, 3],
    });
    assert.equal(match.turn, 1);
    assert.equal(match.ballInHand, true);
    assert.match(match.message, /开球/);
  });
}

test('eight respots the eight on the opening break', () => {
  const { match, balls } = start('eight');
  assert.equal(match.isBreak, true);
  assert.deepEqual(takeShot(match, balls, { firstHit: 1, pocketed: [8] }), { respot: [8] });
  assert.equal(match.isBreak, false);
  assert.equal(match.turn, 0);
  assert.equal(match.winner, null);
  assert.equal(match.ballInHand, false);
});

test('live racks shuffle the balls and introduce small gaps without breaking the rack layout', () => {
  for (const mode of ['eight', 'nine']) {
    const table = DEFAULT_TABLE;
    const reference = rackBalls(mode, table);
    const first = rackBalls(mode, table, () => 0.17);
    const second = rackBalls(mode, table, () => 0.81);
    assert.deepEqual(first, rackBalls(mode, table, () => 0.17));
    assert.notDeepEqual(first.map(ball => ball.id), second.map(ball => ball.id));
    for (const rack of [first, second]) {
      const centerIndex = reference.findIndex(ball => ball.id === (mode === 'eight' ? 8 : 9));
      assert.equal(rack[centerIndex].id, reference[centerIndex].id);
      assert.deepEqual(rack.slice(0, 2), reference.slice(0, 2));
      assert.deepEqual(rack.map(ball => ball.id).sort((a, b) => a - b),
        reference.map(ball => ball.id).sort((a, b) => a - b));
      if (mode === 'eight') assert.notEqual(rack.at(-1).id < 8, rack.at(-5).id < 8);
      for (const [index, ball] of rack.entries()) {
        assert.ok(Math.hypot(ball.x - reference[index].x, ball.z - reference[index].z) < 0.002);
        assert.ok(rack.slice(index + 1).every(other =>
          Math.hypot(ball.x - other.x, ball.z - other.z) >= 2 * table.radius));
      }
    }
  }
});

test('nine wins on a legal break potting the nine', () => {
  const { match, balls } = start('nine');
  const tail = balls.find(({ id }) => id === 2);
  assert.equal(tail.x, Math.max(...balls.map(({ x }) => x)));
  assert.deepEqual(takeShot(match, balls, { firstHit: 1, pocketed: [9] }), { respot: [] });
  assert.equal(match.winner, 0);
});

test('eight stays open on break and assigns groups on the next legal pot', () => {
  const { match, balls } = start('eight');
  takeShot(match, balls, { firstHit: 1, pocketed: [1] });
  assert.deepEqual(match.groups, [null, null]);

  takeShot(match, balls, { firstHit: 10, pocketed: [10, 2] });
  assert.deepEqual(match.groups, ['stripes', 'solids']);
  assert.equal(match.turn, 0);
  assert.ok(match.targets(balls).every((id) => id > 8 && id !== 10));

  takeShot(match, balls, { firstHit: 9, pocketed: [3] });
  assert.equal(match.turn, 1);
  assert.equal(match.ballInHand, false);
});

test('eight loses the rack when the eight drops before the final group ball', () => {
  const { match, balls } = start('eight');
  takeShot(match, balls, { firstHit: 1, pocketed: [1] });
  takeShot(match, balls, { firstHit: 2, pocketed: [2, 3, 4, 5, 6] });
  takeShot(match, balls, { firstHit: 7, pocketed: [7, 8] });
  assert.equal(match.winner, 1);
});

test('eight wins by legally pocketing the black in any pocket after all group balls', () => {
  for (let pocket = 0; pocket < 6; pocket++) {
    const { match, balls } = start('eight');
    takeShot(match, balls, { firstHit: 1, pocketed: [1] });
    takeShot(match, balls, { firstHit: 2, pocketed: [2, 3, 4, 5, 6, 7] });
    assert.deepEqual(match.targets(balls), [8]);
    takeShot(match, balls, { firstHit: 8, pocketed: [8], pocketByBall: { 8: pocket } });
    assert.equal(match.winner, 0);
    assert.deepEqual(match.targets(balls), []);
  }
});

test('eight loses the rack if the cue ball follows the legally targeted eight', () => {
  const { match, balls } = start('eight');
  takeShot(match, balls, { firstHit: 1, pocketed: [1] });
  takeShot(match, balls, { firstHit: 2, pocketed: [2, 3, 4, 5, 6, 7] });
  takeShot(match, balls, { firstHit: 8, pocketed: [8, 0], pocketByBall: { 8: 0, 0: 1 } });
  assert.equal(match.winner, 1);
});

test('nine allows a combination win after contacting the lowest ball first', () => {
  const { match, balls } = start('nine');
  takeShot(match, balls, { firstHit: 1, pocketed: [1, 3] });
  assert.deepEqual(match.targets(balls), [2]);
  takeShot(match, balls, { firstHit: 2, pocketed: [9] });
  assert.equal(match.winner, 0);
});

test('nine respots the nine on a foul and grants the opponent ball in hand', () => {
  const { match, balls } = start('nine');
  takeShot(match, balls, { firstHit: 1, railAfterContact: true, railBalls: [1, 2, 3, 4] });
  assert.equal(match.turn, 1);
  assert.equal(match.ballInHand, false);

  const result = takeShot(match, balls, { firstHit: 5, pocketed: [9, 0] });
  assert.deepEqual(result, { respot: [9] });
  assert.equal(match.turn, 0);
  assert.equal(match.winner, null);
  assert.equal(match.ballInHand, true);
  assert.match(match.message, /自由球/);
});

test('contacting a legal ball without a pocket or rail is a foul', () => {
  const { match, balls } = start('nine');
  takeShot(match, balls, { firstHit: 1, pocketed: [1] });
  takeShot(match, balls, { firstHit: 2 });
  assert.equal(match.turn, 1);
  assert.equal(match.ballInHand, true);
});
