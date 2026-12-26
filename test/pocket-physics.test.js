import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Game } from '../src/game.js';
import { overPocketCut, rayPocketCut } from '../src/pocket-physics.js';
import { Physics, PHYSICS_STEP } from '../src/physics.js';
import { cushionSegments, cushionThroat, pocketLayout } from '../src/scene-geometry.js';
import { TABLES, withPocketMouths } from '../src/table.js';

function play(game, power) {
  assert.ok(game.shoot(power));
  for (let tick = 0; tick < 80 && game.inShot; tick++) game.tick(0.25);
  assert.equal(game.inShot, false);
}

test('a measured cut down either rail can pocket a frozen ball or rattle out', () => {
  const table = TABLES.duya;
  for (const pocket of pocketLayout(table).filter(pocket => pocket.x)) {
    for (const along of ['x', 'z']) {
      const across = along === 'x' ? 'z' : 'x';
      const forward = Math.sign(pocket[along]);
      const outward = Math.sign(pocket[across]);
      const ball = { id: 1, [along]: pocket[along] - forward * 0.37, [across]: pocket[across] - outward * table.radius };
      const cut = 15 * Math.PI / 180;
      const direction = { [along]: forward * Math.cos(cut), [across]: outward * Math.sin(cut) };
      const cue = { id: 0, [along]: ball[along] - forward * 2 * table.radius - direction[along] * 0.27,
        [across]: ball[across] - direction[across] * 0.27 };
      let pots = 0;
      for (const offset of [-0.8, -0.4, -0.2, 0, 0.2, 0.4, 0.8]) {
        const game = new Game('nine', table, undefined, [cue, ball]);
        game.angle = Math.atan2(direction.z, direction.x) + offset * Math.PI / 180;
        play(game, 0.35);
        if (game.physics.events.pocketByBall[1] === pocket.index) pots++;
      }
      assert.ok(pots > 0 && pots < 7, `pocket ${pocket.index} along ${along}: ${pots}/7`);
    }
  }
});

test('the stroke guide follows a rail-frozen object past the tangent shoulder into the corner', () => {
  const table = TABLES.duya;
  const z = table.width / 2 - table.radius;
  const game = new Game('nine', table, undefined, [{ id: 0, x: 0.57, z }, { id: 1, x: 0.90, z }]);
  game.angle = 0;
  const aim = game.previewStroke(0.35);
  assert.equal(aim.hit, 1);
  assert.equal(aim.objectPocket, 5);
  play(game, 0.35);
  assert.equal(game.physics.events.pocketByBall[1], aim.objectPocket);
});

function rollIntoPocket(table, index, speed, dt = PHYSICS_STEP) {
  const pocket = table.pockets[index];
  const scale = pocket.x ? Math.SQRT1_2 : 1;
  const nx = Math.sign(pocket.x) * scale;
  const nz = Math.sign(pocket.z) * scale;
  const physics = new Physics([{ id: 0, x: pocket.x - nx * 0.18, z: pocket.z - nz * 0.18 }], table);
  const { cue, radius } = physics;
  Object.assign(cue, { vx: nx * speed, vz: nz * speed, wx: nz * speed / radius, wz: -nx * speed / radius });
  physics.moving = true;
  const drop = [];
  for (let tick = 0; tick < 8 / dt && physics.moving; tick++) {
    physics.advance(dt, () => {
      if (cue.height < 0) drop.push({ time: physics.shotTime, height: cue.height, pocketed: cue.pocketed });
    });
  }
  assert.equal(physics.moving, false);
  return { events: physics.events, drop };
}

test('a ball visibly falls below the slate before the rules award the pocket', () => {
  const { events, drop } = rollIntoPocket(TABLES.duya, 4, 0.48);
  assert.equal(events.pocketByBall[0], 4);
  assert.ok(drop.length > 20);
  assert.equal(drop[0].pocketed, false);
  assert.ok(drop.at(-1).time - drop[0].time > 0.06);
  assert.ok(drop.at(-1).height <= -TABLES.duya.radius * 2);
  assert.equal(drop.at(-1).pocketed, true);
});

test('hard center entries use the correct pocket on every side, including at the tightest setting', () => {
  for (const table of [TABLES.duya, withPocketMouths(TABLES.duya, 76, 76), withPocketMouths(TABLES.duya, 105, 105)]) {
    for (let pocket = 0; pocket < table.pockets.length; pocket++) {
      const { events } = rollIntoPocket(table, pocket, 5.2, 1 / 30);
      assert.equal(events.pocketByBall[0], pocket);
      assert.deepEqual(events.offTable, []);
    }
  }
});

test('the slate mouth flares sideways into the cheeks while holding a shelf at the center line', () => {
  for (const table of [TABLES.duya, withPocketMouths(TABLES.duya, 76, 76), withPocketMouths(TABLES.duya, 105, 105)]) {
    for (const pocket of pocketLayout(table)) {
      const { cut, nx, nz } = pocket;
      assert.ok(cut);
      const at = (across, outward) => overPocketCut(
        cut.x + nz * across + nx * outward, cut.z - nx * across + nz * outward, pocket);
      assert.ok(at(cut.halfWidth - 0.002, 0), 'the slate opening extends sideways under the cloth-covered jaws');
      assert.ok(!at(0, -cut.halfDepth - 0.001), 'the approach from the table still has a shelf');
      assert.ok(at(0, -cut.halfDepth + 0.001), 'the center drops after crossing the shelf');
      assert.ok(!at(cut.halfWidth + 0.004, 0), 'the outer bed still supports the cushions');
      const across = cut.halfWidth * 0.8;
      const origin = { x: cut.x + across * nz - 0.1 * nx, z: cut.z - across * nx - 0.1 * nz };
      const hit = rayPocketCut(origin, { x: nx, z: nz }, pocket);
      assert.ok(Math.abs(hit - (0.1 - 0.6 * cut.halfDepth)) < 1e-9, 'the guide reaches the same shelf edge');
    }
  }
});

test('a ball that drifts sideways after entering the throat still catches the cloth rail', () => {
  for (const index of [4, 5]) {
    const pocket = pocketLayout(TABLES.duya)[index];
    const { x, z, nx, nz } = pocket;
    const rail = cushionSegments(TABLES.duya).find(rail =>
      rail.side === 1 && (x ? rail.axis === 'z' : rail.axis === 'x' && rail.min > 0));
    const face = cushionThroat(TABLES.duya, rail, x ? 'max' : 'min').contact;
    const throat = (face.x - x) * nx + (face.z - z) * nz;
    const run = 0.13;
    const drift = 0.4;
    const across = pocket.mouth / 2 - TABLES.duya.radius - 0.002 - run * drift;
    const physics = new Physics([{ id: 0, x: x + nx * (throat - run) + nz * across,
      z: z + nz * (throat - run) - nx * across }]);
    const { cue, radius } = physics;
    const vx = 1.4 * (nx + nz * drift);
    const vz = 1.4 * (nz - nx * drift);
    Object.assign(cue, { vx, vz, wx: vz / radius, wz: -vx / radius });
    const impacts = [];
    physics.onImpact = kind => impacts.push([kind, (cue.x - x) * nx + (cue.z - z) * nz - throat]);
    physics.moving = true;
    for (let tick = 0; tick < 1440 && physics.moving; tick++) physics.step();
    assert.equal(impacts[0]?.[0], 'rail');
    assert.ok(impacts[0][1] > 0.002 && impacts[0][1] <= face.length, 'contact is on the straight throat face');
    assert.equal(physics.moving, false);
    assert.deepEqual(physics.events.offTable, []);
  }
});

test('the middle-pocket cheek catches a descending ball below the rail nose', () => {
  const physics = new Physics([{ id: 0, x: 0.019, z: 0.682 }]);
  const { cue } = physics;
  Object.assign(cue, { height: -0.014, dropPocket: 4, vx: 0.26, vy: -0.4, vz: 0.8 });
  const impacts = [];
  physics.onImpact = kind => impacts.push(kind);
  physics.step();
  assert.deepEqual(impacts, ['rail']);
  assert.ok(cue.vx < 0);
  const jaw = physics.cushions.find(rail => rail.axis === 'z' && rail.edge > 0 && rail.start > 0).nearJaw;
  assert.ok(Math.hypot(cue.x - jaw.x, cue.z - jaw.z) >= jaw.radius + physics.radius - 0.0005);
});

test('a low descending ball can fall in while a jump that clears the collar goes off table', () => {
  for (const [height, vy, vz, makesPocket] of [[0.018, -0.22, 0.8, true], [0.14, 0.04, 5, false]]) {
    const physics = new Physics([{ id: 0, x: 0, z: 0.615 }]);
    Object.assign(physics.cue, { height, vy, vz });
    physics.moving = true;
    for (let elapsed = 0; elapsed < 2 && physics.moving; elapsed += 0.025) physics.advance(0.025);
    assert.equal(physics.moving, false);
    assert.deepEqual(physics.events.pocketed, makesPocket ? [0] : []);
    assert.deepEqual(physics.events.offTable, makesPocket ? [] : [0]);
  }
});
