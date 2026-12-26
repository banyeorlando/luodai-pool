import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planComputerShot } from '../src/computer.js';
import { Game } from '../src/game.js';
import { TABLES, withPocketMouths } from '../src/table.js';

const neutral = () => 0.5;
const rackRandom = seed => () => ((seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0) / 2 ** 32);

test('a pro plays routine pots reliably with small independent aim and pace errors', () => {
  for (const mode of ['eight', 'nine']) {
    const id = mode === 'eight' ? 8 : 9;
    const attempts = [0.1, 0.5, 0.9].map(value => {
      const game = layout(mode, { 0: [0, 0.2], [id]: [0, 0.43] });
      const plan = planComputerShot(game, () => value, 'pro');
      playPlan(game, plan);
      assert.equal(game.match.winner, 1);
      return plan;
    });
    assert.ok(Math.abs(attempts[0].angle - attempts[2].angle) > 0.0005);
    assert.ok(Math.abs(attempts[0].power - attempts[2].power) > 0.002);
  }
});

test('the eight-ball expert plays safe when a table-length cut fails on either side of perfect aim', () => {
  const game = layout('eight', { 0: [-1.0631, 0.3115], 1: [0.6489, 0.2574],
    9: [0.44, -0.5044], 10: [0.9519, 0.3825], 8: [-0.1238, 0.493] });
  game.match.groups = ['stripes', 'solids'];
  playPlan(game, planComputerShot(game, neutral));
  assert.equal(game.physics.events.firstHit, 1);
  assert.deepEqual(game.physics.events.pocketed, []);
  assert.equal(game.match.turn, 0);
  assert.equal(game.match.ballInHand, false);
});

test('the expert sees the short route along the cushion for a frozen black', () => {
  const table = TABLES.duya;
  const z = table.width / 2 - table.radius;
  const cut = Math.PI / 18;
  const game = layout('eight', { 0: [0.96 - 2 * table.radius - 0.25 * Math.cos(cut), z - 0.25 * Math.sin(cut)],
    8: [0.96, z] });
  playPlan(game, planComputerShot(game, neutral));
  assert.equal(game.physics.events.pocketByBall[8], 5);
  assert.equal(game.match.winner, 1);
});

function layout(mode, positions, table) {
  const game = new Game(mode, table);
  game.match.turn = 1;
  game.match.isBreak = false;
  for (const ball of game.physics.balls) ball.pocketed = true;
  for (const [id, [x, z]] of Object.entries(positions)) {
    assert.ok(game.physics.placeBall(Number(id), x, z), 'test position is legal');
  }
  return game;
}

function playPlan(game, plan) {
  assert.ok(plan);
  if (plan.placement) assert.ok(game.match.isBreak
    ? game.placeBreakCue(plan.placement)
    : game.placeCue(plan.placement));
  game.angle = plan.angle;
  assert.ok(game.shoot(plan.power, plan.spin, 0, plan.pitch));
  for (let frame = 0; frame < 1_200 && game.inShot; frame++) game.tick(1 / 60);
  assert.equal(game.inShot, false);
}

test('the computer breaks legally in either game mode', () => {
  for (const mode of ['eight', 'nine']) {
    const game = new Game(mode, withPocketMouths(TABLES.duya, 76, 76));
    game.match.turn = 1;
    playPlan(game, planComputerShot(game, neutral));
    assert.equal(game.physics.events.firstHit, 1);
    assert.equal(game.match.isBreak, false);
    assert.equal(game.match.ballInHand, false);
  }
});

test('the same expert break produces both dry and scoring racks', () => {
  for (const mode of ['eight', 'nine']) {
    let scoring = 0;
    let first;
    for (let seed = 1; seed <= 16; seed++) {
      const game = new Game(mode, TABLES.duya, rackRandom(seed * 78029));
      game.match.turn = 1;
      const plan = planComputerShot(game, neutral);
      first ??= plan;
      assert.deepEqual(plan, first);
      playPlan(game, plan);
      assert.equal(game.physics.events.firstHit, 1);
      if (game.physics.events.pocketed.some(id => id !== 0)) scoring++;
    }
    assert.ok(scoring > 0 && scoring < 16);
  }
});

test('the computer legally sinks the black without a pocket declaration', () => {
  const game = layout('eight', { 0: [0, 0.2], 8: [0, 0.43], 9: [-0.7, -0.3] });
  game.match.groups = ['stripes', 'solids'];
  const plan = planComputerShot(game, neutral);
  assert.equal('pocket' in plan, false);
  playPlan(game, plan);
  assert.equal(game.match.winner, 1);
  assert.equal(game.physics.events.pocketByBall[8], 4);
});

test('the computer chooses a legal ball-in-hand placement without changing the live rack', () => {
  const game = layout('nine', { 0: [0.45, 0], 9: [0, 0.43] });
  game.match.ballInHand = true;
  game.cue.pocketed = true;
  const before = JSON.stringify({ match: game.match, balls: game.physics.balls });
  const plan = planComputerShot(game, neutral);
  assert.equal(JSON.stringify({ match: game.match, balls: game.physics.balls }), before);
  assert.ok(plan?.placement);
  assert.ok(game.physics.canPlace(0, plan.placement.x, plan.placement.z));
  playPlan(game, plan);
  assert.equal(game.match.winner, 1);
});

test('the computer can use a cushion when the lowest ball is fully covered', () => {
  const game = layout('nine', { 0: [-0.5, 0], 1: [0.35, 0], 2: [-0.1, 0], 9: [0.9, -0.3] });
  assert.equal(game.physics.aim(0).hit, 2);
  playPlan(game, planComputerShot(game, neutral, 'club'));
  assert.equal(game.physics.events.firstHit, 1);
  assert.equal(game.match.ballInHand, false);
});

test('the expert jumps the blocker to pot the lowest ball without scratching', () => {
  const game = layout('nine', {
    0: [0.25, -0.38],
    1: [0, 0.45],
    4: [0.155, -0.086317],
    7: [0.207, -0.522], // Also cover the one-cushion route around the four.
    9: [0.9, -0.3],
  });
  const plan = planComputerShot(game, neutral);
  assert.ok(plan?.pitch >= 0.5);
  playPlan(game, plan);
  assert.equal(game.match.turn, 1);
  assert.equal(game.physics.events.firstHit, 1);
  assert.deepEqual(game.physics.events.pocketed, [1]);
  assert.deepEqual(game.physics.events.offTable, []);
});

test('the planner stays idle once the rack is over or while balls are moving', () => {
  const game = new Game('eight');
  game.shoot(0.93);
  assert.equal(planComputerShot(game, neutral), null);
  game.inShot = false;
  game.match.winner = 0;
  assert.equal(planComputerShot(game, neutral), null);
});

function canPotDirectly(game, id, pocketIndex) {
  const target = game.physics.balls.find(ball => ball.id === id);
  return game.table.pockets.some((pocket, index) => {
    if (pocketIndex !== undefined && pocketIndex !== index) return false;
    const dx = pocket.x - target.x;
    const dz = pocket.z - target.z;
    const norm = Math.hypot(dx, dz);
    const ghostX = target.x - 2 * game.table.radius * dx / norm;
    const ghostZ = target.z - 2 * game.table.radius * dz / norm;
    const angle = Math.atan2(ghostZ - game.cue.z, ghostX - game.cue.x);
    if ((dx * Math.cos(angle) + dz * Math.sin(angle)) / norm < 0.27) return false;
    const aim = game.physics.aim(angle);
    return aim?.hit === id && aim.objectPocket === index;
  });
}

test('the expert pots by banking the object ball when every direct pocket is covered', () => {
  const game = layout('nine', {
    0: [0.237541, -0.463787],
    1: [0.129255, -0.571796],
    4: [-0.1909, 0.1339],
    7: [0.4224, 0.3755],
    9: [-0.4915, 0.143],
  });
  assert.equal(canPotDirectly(game, 1), false);
  playPlan(game, planComputerShot(game, neutral));
  assert.equal(game.match.turn, 1);
  assert.equal(game.match.ballInHand, false);
  assert.equal(game.physics.events.firstHit, 1);
  assert.ok(game.physics.events.railBalls.includes(1));
  assert.ok(game.physics.events.pocketed.includes(1));
  assert.ok(!game.physics.events.pocketed.includes(0));
});

test('the expert adjusts pace to leave a direct shot after potting the three', () => {
  const game = layout('nine', { 0: [0.024, 0.578], 3: [0.700, -0.038], 4: [0.041, 0.056], 9: [1.165, -0.133] });

  const plan = planComputerShot(game, neutral);
  playPlan(game, plan);

  assert.equal(game.match.turn, 1);
  assert.deepEqual(game.physics.events.pocketed, [3]);
  assert.ok(canPotDirectly(game, 4));
  playPlan(game, planComputerShot(game, neutral, 'pro', plan.continuation ?? []));
  assert.deepEqual(game.physics.events.pocketed, [4]);
});

test('the computer can choose a softer legal safety that denies a direct pot', () => {
  const game = layout('nine', { 0: [-0.7, -0.37], 1: [0.84, -0.42], 9: [-0.2, -0.327] });
  const plan = planComputerShot(game, neutral, 'club');

  playPlan(game, plan);

  assert.equal(game.match.turn, 0);
  assert.equal(game.match.ballInHand, false);
  assert.deepEqual(game.physics.events.pocketed, []);
  assert.ok(plan.power < 0.6);
  assert.equal(canPotDirectly(game, 1), false);
});

test('the expert avoids a safety that gives the opponent an immediate cushion win', () => {
  const rack = () => {
    const game = layout('eight', { 0: [-0.8241, 0.5113], 1: [0.2923, -0.5822], 8: [0.1761, -0.5421] });
    game.match.groups = ['stripes', 'solids'];
    return game;
  };
  const easy = rack();
  playPlan(easy, planComputerShot(easy, neutral, 'casual'));
  assert.equal(easy.match.turn, 0);
  playPlan(easy, { angle: -2.2063656775314042, power: 0.84, spin: 0 });
  assert.equal(easy.match.winner, 0);
  assert.ok(easy.physics.events.railAfterContact);

  const expert = rack();
  playPlan(expert, planComputerShot(expert, neutral));
  assert.equal(expert.match.turn, 0);
  assert.equal(expert.match.ballInHand, false);
  playPlan(expert, planComputerShot(expert, neutral));
  assert.equal(expert.match.winner, null);
});

test('the computer can win immediately with a legal nine-ball combination', () => {
  const game = layout('nine', { 0: [0.72, -0.12], 3: [0.29, 0.295], 9: [0.055, 0.44] });
  playPlan(game, planComputerShot(game, neutral));
  assert.equal(game.physics.events.firstHit, 3);
  assert.equal(game.match.winner, 1);
  assert.deepEqual(game.physics.events.pocketed, [9]);
});

test('the expert prefers a reliable direct pot to a fragile nine-ball combination', () => {
  const game = layout('nine', { 0: [-0.7949, -0.1368], 1: [-0.2724, 0.3508], 9: [0.8797, -0.0609] });
  playPlan(game, planComputerShot(game, neutral));
  assert.deepEqual(game.physics.events.pocketed, [1]);
  assert.equal(game.match.turn, 1);
  assert.equal(game.match.ballInHand, false);
});

test('the expert plays safe over a scratch-prone long pot that leaves poor position', () => {
  const game = layout('nine', {
    0: [-1.0631, 0.3115], 1: [0.6489, 0.2574], 4: [0.44, -0.5044], 6: [0.9519, 0.3825], 9: [-0.1238, 0.493],
  });
  playPlan(game, planComputerShot(game, neutral));
  assert.deepEqual(game.physics.events.pocketed, []);
  assert.equal(game.match.turn, 0);
  assert.equal(game.match.ballInHand, false);
});

test('the expert plays safe over a bank that needs a precise angle', () => {
  const game = layout('nine', { 0: [1.0191, 0.4069], 1: [-0.7958, -0.4528], 4: [-0.9521, -0.5243], 9: [0.2614, -0.4895] });
  playPlan(game, planComputerShot(game, neutral));
  assert.deepEqual(game.physics.events.pocketed, []);
  assert.equal(game.match.turn, 0);
  assert.equal(game.match.ballInHand, false);
});

test('the expert avoids leaving a known bank on an early ball when playing safe', () => {
  const game = layout('nine', {
    0: [0.3756, 0.5038], 1: [0.2089, -0.5307], 4: [-0.1909, 0.1339], 7: [0.4224, 0.3755], 9: [-0.4915, 0.143],
  });
  playPlan(game, planComputerShot(game, neutral));
  assert.deepEqual(game.physics.events.pocketed, []);
  assert.equal(game.match.turn, 0);
  assert.equal(game.match.ballInHand, false);
  playPlan(game, { angle: -2.6708176645743635, power: 0.627355417676687, spin: 0 });
  assert.ok(!game.physics.events.pocketed.includes(1));
});

test('the expert chooses position for a winning combination two shots ahead', () => {
  const game = layout('nine', { 0: [0.7297, 0.041], 1: [0.8218, 0.3173], 2: [0.29, 0.295], 9: [0.055, 0.44] });
  const first = planComputerShot(game, neutral);
  assert.equal(first.continuation?.length, 1);
  playPlan(game, first);
  assert.deepEqual(game.physics.events.pocketed, [1]);
  assert.equal(game.match.turn, 1);

  playPlan(game, planComputerShot(game, neutral, 'pro', first.continuation));
  assert.equal(game.physics.events.firstHit, 2);
  assert.deepEqual(game.physics.events.pocketed, [9]);
  assert.equal(game.match.winner, 1);
});

const CLEARANCE = { 0: [0.9259, -0.1419], 4: [0.9721, 0.3309], 5: [0.7401, -0.2154], 6: [-0.1708, -0.4933], 9: [-1.0552, -0.2882] };

test('the computer runs the last four in order without giving up the table', () => {
  const game = layout('nine', CLEARANCE);

  let continuation = [];
  for (const [index, id] of [4, 5, 6, 9].entries()) {
    const plan = planComputerShot(game, neutral, 'pro', continuation);
    if (continuation.length) {
      assert.equal(plan.angle, continuation[0].shot.angle);
      assert.equal(plan.power, continuation[0].shot.power);
      assert.equal(plan.continuation?.[0], continuation[1]);
    }
    continuation = plan.continuation ?? [];
    assert.equal(continuation.length, 3 - index);
    playPlan(game, plan);
    assert.deepEqual(game.physics.events.pocketed, [id]);
    assert.equal(game.match.turn, 1);
    assert.equal(game.match.ballInHand, false);
  }
  assert.equal(game.match.winner, 1);
});

test('moving a ball invalidates a previously verified winning line', () => {
  const game = layout('nine', CLEARANCE);
  const first = planComputerShot(game, neutral);
  assert.ok(first.continuation?.length > 1);
  playPlan(game, first);
  assert.ok(game.physics.placeBall(9, -0.18, -0.56));
  const next = planComputerShot(game, neutral, 'pro', first.continuation);
  assert.notEqual(next.continuation?.[0], first.continuation[1]);
  playPlan(game, next);
  assert.equal(game.match.ballInHand, false);
  assert.equal(game.physics.events.firstHit, 5);
});

test('the computer clears its group and black in one eight-ball visit', () => {
  const game = layout('eight', {
    0: [0.16247066404111677, 0.04414160849992188],
    4: [0.0323, 0.4272],
    5: [-0.9738, 0.4032],
    6: [0.1205, 0.5226],
    8: [-0.0706, -0.5766],
    12: [-0.45, -0.2],
  });
  game.match.groups = ['stripes', 'solids'];
  const potted = [];
  for (let stroke = 0; stroke < 4 && game.match.winner === null; stroke++) {
    playPlan(game, planComputerShot(game, neutral));
    assert.equal(game.match.turn, 1);
    assert.equal(game.match.ballInHand, false);
    potted.push(...game.physics.events.pocketed);
  }
  assert.equal(potted.at(-1), 8);
  assert.deepEqual(potted.sort((a, b) => a - b), [4, 5, 6, 8]);
  assert.equal(game.match.winner, 1);
});
