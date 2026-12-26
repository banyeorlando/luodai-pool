import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Physics, TABLE } from '../src/physics.js';
import { rackBalls } from '../src/rules.js';
import { cushionJaw, cushionSegments } from '../src/scene-geometry.js';
import { breakLineX, TABLES } from '../src/table.js';

const cue = (x, z = 0) => ({ id: 0, x, z });
const ball = (id, x, z = 0) => ({ id, x, z });
const radius = 0.028575;

function advanceUntil(physics, condition, dt = 1 / 60) {
  for (let elapsed = 0; elapsed < 20; elapsed += dt) {
    if (condition()) return;
    physics.advance(dt);
  }
  assert.fail('The expected event did not occur');
}

function near(actual, expected, tolerance = 1e-6) {
  assert.ok(
    Math.abs(actual - expected) < tolerance,
    `${actual} is not near ${expected}`,
  );
}

test('uses six pockets and the default playing area dimensions', () => {
  assert.equal(TABLE.length, 2.54);
  assert.equal(TABLE.width, 1.26);
  assert.equal(TABLE.radius, radius);
  assert.equal(TABLE.pockets.length, 6);
  assert.equal(TABLE.pockets.filter((pocket) => pocket.x === 0).length, 2);
});

test('a cue shot transfers speed and records the first contacted ball', () => {
  const physics = new Physics([cue(-0.65), ball(4, -0.22)]);
  assert.equal(physics.shoot(0, 0), false);
  assert.equal(physics.shoot(Number.NaN, 0.6), false);
  assert.equal(physics.shoot(0, 0.6), true);
  assert.equal(physics.shoot(Math.PI, 0.4), false);

  advanceUntil(physics, () => physics.events.firstHit !== null);
  assert.equal(physics.events.firstHit, 4);
  assert.ok(physics.balls[1].vx > 2);
  assert.ok(physics.balls[0].vx < 0.2);
  assert.ok(physics.balls[1].x - physics.balls[0].x >= 2 * radius - 1e-8);
});

test('topspin carries the cue ball forward after a full hit', () => {
  const physics = new Physics([cue(-0.6), ball(4, -0.45)]);
  physics.shoot(0, 0.58, 1);
  advanceUntil(physics, () => physics.events.firstHit !== null, 1 / 480);
  const atImpact = physics.cue.x;
  physics.advance(0.25);
  assert.ok(physics.cue.x > atImpact + 0.04, 'the cue ball follows the object ball');
});

test('backspin draws the cue ball back after a full hit', () => {
  const physics = new Physics([cue(-0.6), ball(4, -0.45)]);
  physics.shoot(0, 0.58, -1);
  advanceUntil(physics, () => physics.events.firstHit !== null, 1 / 480);
  const atImpact = physics.cue.x;
  physics.advance(0.25);
  assert.ok(physics.cue.x < atImpact - 0.035, 'the cue ball draws back towards the player');
});

test('a rolling center-ball shot leaves a straight cushion near its mirror angle', () => {
  const incidence = Math.PI / 6;
  for (const power of [0.25, 0.34]) {
    const physics = new Physics([cue(0.55)]);
    physics.shoot(Math.PI / 2 - incidence, power);
    advanceUntil(physics, () => physics.cue.vz < 0, 1 / 480);
    physics.advance(0.2);
    const { vx, vz } = physics.cue;
    assert.ok(vx > 0 && vz < 0);
    near(Math.atan2(vx, -vz), incidence, 7 * Math.PI / 180);
  }
});

test('left and right english send a square cushion rebound to opposite sides', () => {
  const velocities = [-1, 1].map((side) => {
    const physics = new Physics([cue(0.75)]);
    assert.ok(physics.shoot(0, 0.66, { x: side, y: 0 }));
    assert.equal(Math.sign(physics.cue.wy), side);
    advanceUntil(physics, () => physics.cue.vx < 0, 1 / 480);
    return physics.cue.vz;
  });
  assert.ok(velocities[0] < -0.15 && velocities[1] > 0.15);
  near(velocities[0], -velocities[1]);
});

test('side spin deflects the cue ball away from the tip and the guide sees the new first hit', () => {
  for (const side of [-1, 1]) {
    const physics = new Physics([cue(-0.62), ball(7, -0.10, -side * 0.062)]);
    const power = 0.42;
    const spin = { x: side, y: 0 };
    assert.equal(physics.aim(0).hit, null);
    assert.equal(physics.aim(0, { power, spin }).hit, 7);
    physics.shoot(0, power, spin);
    const heading = Math.atan2(physics.cue.vz, physics.cue.vx);
    assert.ok(heading * side < -0.01 && heading * side > -0.05);
    advanceUntil(physics, () => physics.events.firstHit !== null, 1 / 480);
    assert.equal(physics.events.firstHit, 7);
  }
});

test('diagonal strike points retain draw and follow as well as side rotation', () => {
  for (const side of [-1, 1]) {
    for (const vertical of [-1, 1]) {
      const physics = new Physics([cue(-0.6), ball(4, -0.45)]);
      assert.ok(physics.shoot(0, 0.58, { x: side, y: vertical }));
      assert.equal(Math.sign(physics.cue.wy), side);
      advanceUntil(physics, () => physics.events.firstHit !== null, 1 / 480);
      const atImpact = physics.cue.x;
      physics.advance(0.25);
      assert.ok((physics.cue.x - atImpact) * vertical > 0.015);
    }
  }
});

test('side rotation can throw a square-hit object ball slightly off its center line', () => {
  const velocities = [-1, 1].map((side) => {
    const spin = { x: side, y: 0 };
    const probe = new Physics([cue(-0.6)]);
    probe.shoot(0, 0.58, spin);
    const heading = Math.atan2(probe.cue.vz, probe.cue.vx);
    const x = Math.cos(heading);
    const z = Math.sin(heading);
    const physics = new Physics([cue(-0.6), ball(4, -0.6 + 0.15 * x, 0.15 * z)]);
    assert.ok(physics.shoot(0, 0.58, spin));
    advanceUntil(physics, () => physics.events.firstHit !== null, 1 / 480);
    const { vx, vz } = physics.balls[1];
    return x * vz - z * vx;
  });
  assert.ok(velocities[0] > 0.02 && velocities[1] < -0.02);
  near(velocities[0], -velocities[1]);
});

test('a narrower middle pocket rejects a shot that fits a wider one', () => {
  const getPocketed = (sideMouth) => {
    const physics = new Physics([cue(0.031, 0.31)], { ...TABLE, sideMouth });
    physics.shoot(Math.PI / 2, 0.48);
    advanceUntil(physics, () => !physics.moving);
    return physics.cue.pocketed;
  };
  assert.equal(getPocketed(0.082), false);
  assert.equal(getPocketed(0.090), true);
});

test('a five percent cue shot can nudge the ball just a few centimeters', () => {
  const physics = new Physics([cue(-0.6)]);
  assert.ok(physics.shoot(0, 0.05));
  advanceUntil(physics, () => !physics.moving);
  const travel = physics.cue.x + 0.6;
  assert.ok(travel > 0.01 && travel < 0.08, `the cue ball traveled ${travel} m`);
});

test('a banking object bounces and counts once for the post-contact rail events', () => {
  const physics = new Physics([cue(-0.6, 0.29), ball(6, -0.6, 0.46)]);
  physics.shoot(Math.PI / 2, 0.48);
  advanceUntil(physics, () => physics.events.railAfterContact);
  assert.equal(physics.events.firstHit, 6);
  assert.ok(physics.balls[1].vz < 0);
  assert.deepEqual(physics.events.railBalls, [6]);

  advanceUntil(physics, () => !physics.moving);
  assert.ok(physics.events.railBalls.filter((id) => id === 6).length === 1);
  assert.equal(physics.shoot(0, 0.2), true);
  assert.deepEqual(physics.events, {
    firstHit: null,
    pocketed: [],
    offTable: [],
    jumpOvers: [],
    illegalJump: false,
    pocketByBall: {},
    railAfterContact: false,
    railBalls: [],
  });
});

test('a ball sent through the middle of a side opening is pocketed', () => {
  const physics = new Physics([cue(0, 0.12), ball(9, 0, 0.32)]);
  const impacts = [];
  physics.onImpact = (kind, strength, position, shotTime) => impacts.push([kind, strength, position, shotTime]);
  physics.shoot(Math.PI / 2, 0.44);
  advanceUntil(physics, () => physics.balls[1].pocketed);
  assert.deepEqual(physics.events.pocketed, [9]);
  assert.deepEqual(TABLE.pockets[physics.events.pocketByBall[9]], {
    x: 0,
    z: TABLE.width / 2,
  });
  assert.equal(physics.events.railAfterContact, false);
  assert.deepEqual(
    impacts.map(([kind]) => kind),
    ['ball', 'pocket'],
  );
  assert.ok(impacts.every(([, strength]) => strength > 0 && strength <= 1));
  assert.ok(impacts.every(([, , position]) => Math.abs(position?.x) < 1e-8));
  assert.ok(impacts[0][2].z < impacts[1][2].z);
  assert.ok(impacts[0][3] > 0 && impacts[0][3] < impacts[1][3]);
});

test('the curved side jaw deflects an off-center approach', () => {
  const physics = new Physics([cue(0.068, 0.31)]);
  const preview = physics.aim(Math.PI / 2);
  assert.equal(preview.hit, null);
  assert.ok(preview.z > TABLE.width / 2 - radius);
  assert.ok(preview.z < TABLE.width / 2 - 0.015);

  physics.shoot(Math.PI / 2, 0.48);
  advanceUntil(physics, () => physics.balls[0].vz < 0);
  assert.ok(physics.balls[0].vx < 0);
  assert.equal(physics.balls[0].pocketed, false);
});

test('a side jaw rebounds from the guide contact at every shot speed', () => {
  const start = cue(-0.335, 0.22);
  const segment = cushionSegments(TABLE).find(({ axis, side, max }) => axis === 'x' && side === 1 && max < 0);
  const jaw = cushionJaw(segment, 'max');
  for (const [degrees, powers] of [[-85, [0.22, 1]], [-55, [0.22, 0.85]]]) {
    const normal = degrees * Math.PI / 180;
    const contactX = jaw.x + (radius + jaw.radius) * Math.cos(normal);
    const contactZ = jaw.z + (radius + jaw.radius) * Math.sin(normal);
    const angle = Math.atan2(contactZ - start.z, contactX - start.x);
    for (const power of powers) {
      const physics = new Physics([start]);
      const preview = physics.aim(angle);
      near(preview.x, contactX);
      near(preview.z, contactZ);
      const impacts = [];
      physics.onImpact = (kind) => impacts.push({ kind, x: physics.cue.x, z: physics.cue.z });
      assert.ok(physics.shoot(angle, power));
      advanceUntil(physics, () => impacts.length || !physics.moving, 1 / 480);
      assert.equal(impacts[0]?.kind, 'rail', `${power} power must contact the jaw first`);
      near(impacts[0].x, contactX);
      near(impacts[0].z, contactZ);
    }
  }
});

test('a corner scratch permits a legal ball-in-hand placement', () => {
  const physics = new Physics([cue(TABLE.length / 2 - 0.34, TABLE.width / 2 - 0.34), ball(1, 0.2)]);
  physics.shoot(Math.PI / 4, 0.48);
  advanceUntil(physics, () => !physics.moving);
  assert.deepEqual(physics.events.pocketed, [0]);
  assert.equal(physics.aim(0), null);
  assert.equal(physics.canPlace(0, 0.221, 0), false);
  assert.equal(physics.placeBall(0, -TABLE.length / 2, 0), false);
  assert.equal(physics.placeBall(0, -0.42, 0.12), true);
  assert.equal(physics.balls[0].pocketed, false);
  assert.equal(physics.balls[0].x, -0.42);
  assert.equal(physics.balls[0].z, 0.12);
  assert.ok(physics.aim(0));
});

test('aim preview selects the nearest ball and predicts its departure vector', () => {
  const physics = new Physics([cue(-0.55), ball(10, 0.5), ball(4, 0.19, 0.02)]);
  const impact = physics.aim(0);
  assert.equal(impact.hit, 4);
  near(impact.x, 0.19 - Math.sqrt((2 * radius) ** 2 - 0.02 ** 2));
  near(impact.z, 0);
  near(impact.objectDirection.z, 0.02 / (2 * radius));
  near(Math.hypot(impact.objectDirection.x, impact.objectDirection.z), 1);

  const cushion = physics.aim(-Math.PI / 2);
  assert.equal(cushion.hit, null);
  near(cushion.z, -TABLE.width / 2 + radius);
});

test('a fast cut sends the object ball along its previewed line', () => {
  const physics = new Physics([cue(-0.504), ball(4, 0.204, 0.05)]);
  const { objectDirection } = physics.aim(0);
  physics.shoot(0, 0.8);
  advanceUntil(physics, () => physics.events.firstHit !== null, 1 / 480);
  const { vx, vz } = physics.balls[1];
  near(
    Math.atan2(vz, vx),
    Math.atan2(objectDirection.z, objectDirection.x),
    0.01,
  );
});

test('a slow cut throws the object ball and the power-aware preview follows it', () => {
  const physics = new Physics([cue(-0.5), ball(4, -0.25, 0.033)]);
  const power = 0.27;
  const straight = physics.aim(0);
  const preview = physics.aim(0, { power });
  assert.equal(preview.reachable, true);

  physics.shoot(0, power);
  advanceUntil(physics, () => physics.events.firstHit !== null, 1 / 480);
  const { vx, vz } = physics.balls[1];
  const angle = Math.atan2(vz, vx);
  assert.ok(Math.atan2(straight.objectDirection.z, straight.objectDirection.x) - angle > 0.015);
  near(Math.atan2(preview.objectDirection.z, preview.objectDirection.x), angle, 0.005);
});

test('the power-aware preview warns when the cue ball cannot reach an object ball', () => {
  const physics = new Physics([cue(-0.5), ball(4, 0.04)]);
  assert.equal(physics.aim(0, { power: 0.05 }).reachable, false);
  assert.equal(physics.aim(0, { power: 0.6 }).reachable, true);
});

test('a tracked ball has the same final orientation at different frame rates', () => {
  const start = [cue(-0.35), ball(4, 0.04, 0.014)];
  const outcomes = [1 / 120, 1 / 30].map(dt => {
    const physics = new Physics(start, TABLE, { trackRotation: true });
    physics.shoot(0, 0.44, { x: 0.2, y: 0.5 });
    advanceUntil(physics, () => !physics.moving, dt);
    return physics.balls[1].orientation;
  });
  assert.deepEqual(outcomes[0], outcomes[1]);
  near(Math.hypot(...outcomes[0]), 1);
  assert.notDeepEqual(outcomes[0], [0, 0, 0, 1]);
});

test('a full rack disperses and settles consistently across frame rates', () => {
  const layout = [cue(-0.63)];
  const gap = 2 * radius + 0.0003;
  for (let row = 0; row < 5; row++) {
    for (let index = 0; index <= row; index++) {
      layout.push(
        ball(
          layout.length,
          TABLE.length / 4 + (row * gap * Math.sqrt(3)) / 2,
          (index - row / 2) * gap,
        ),
      );
    }
  }
  const fastFrames = new Physics(layout);
  const slowFrames = new Physics(layout);
  fastFrames.shoot(0, 1);
  slowFrames.shoot(0, 1);
  advanceUntil(fastFrames, () => !fastFrames.moving, 1 / 120);
  advanceUntil(slowFrames, () => !slowFrames.moving, 1 / 30);

  assert.equal(slowFrames.events.firstHit, 1);
  assert.deepEqual(slowFrames.events, fastFrames.events);
  let displaced = 0;
  for (const current of slowFrames.balls) {
    near(current.x, fastFrames.balls[current.id].x);
    near(current.z, fastFrames.balls[current.id].z);
    assert.equal(current.vx, 0);
    assert.equal(current.vz, 0);
    const origin = layout[current.id];
    if (
      current.id > 0 &&
      Math.hypot(current.x - origin.x, current.z - origin.z) > 0.08
    )
      displaced++;
  }
  assert.ok(displaced >= 8, `Only ${displaced} object balls dispersed`);
});

for (const mode of ['eight', 'nine']) {
  test(`strong ${mode}-ball breaks usually send at least three objects over the head string`, () => {
    function play(seed, power) {
      const random = () => ((seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0) / 2 ** 32);
      const physics = new Physics(rackBalls(mode, TABLE, random));
      const crossed = new Set();
      physics.shoot(0, power, 0, { breakShot: true });
      for (let tick = 0; tick < 12_000 && physics.moving; tick++) {
        physics.step();
        for (const ball of physics.balls) {
          if (ball.id && !ball.pocketed && ball.x < breakLineX(TABLE)) crossed.add(ball.id);
        }
      }
      assert.equal(physics.moving, false);
      assert.deepEqual(physics.events.breakLineBalls, [...crossed]);
      return crossed.size;
    }
    const counts = Array.from({ length: 32 }, (_, i) => play(Math.imul(i + 1, 2_654_435_761), 0.93));
    const passes = counts.filter(count => count >= 3).length;
    assert.ok(passes >= 20 && passes < counts.length, `${passes}/${counts.length} strong breaks crossed with three`);
    assert.ok(new Set(counts).size >= 3);
    assert.ok(play(84, 0.4) < 3);
  });

  test(`submillimeter ${mode}-ball rack variation changes a repeatable break`, () => {
    const outcomes = [0.17, 0.81, 0.17].map(value => {
      const table = TABLES.duya;
      const rack = rackBalls(mode, table, () => value);
      const physics = new Physics(rack, table);
      physics.shoot(0, 0.93, 0, { breakShot: true });
      advanceUntil(physics, () => !physics.moving);
      assert.equal(physics.events.firstHit, 1);
      assert.ok(physics.events.pocketed.some(id => id !== 0)
        || physics.events.railBalls.filter(id => id !== 0).length >= 4);
      return physics.balls.map(({ x, z }) => [x, z]);
    });

    assert.deepEqual(outcomes[0], outcomes[2]);
    assert.ok(outcomes[0].some(([x, z], index) =>
      Math.hypot(x - outcomes[1][index][0], z - outcomes[1][index][1]) > 0.08));
  });

  test(`a full-power ${mode}-ball break moves every ball out of its starting footprint`, () => {
    for (const table of Object.values(TABLES)) {
      const rack = rackBalls(mode, table);
      const physics = new Physics(rack, table);
      const displacements = new Map(rack.map(({ id }) => [id, 0]));
      assert.ok(physics.shoot(0, 1));

      advanceUntil(physics, () => {
        for (const [index, current] of physics.balls.entries()) {
          const start = rack[index];
          const movement = Math.hypot(current.x - start.x, current.z - start.z);
          displacements.set(current.id, Math.max(displacements.get(current.id), movement));
        }
        return !physics.moving;
      }, 1 / 120);

      assert.equal(physics.events.firstHit, 1);
      assert.ok(physics.events.railBalls.length >= 4 || physics.events.pocketed.some(id => id !== 0));
      for (const [id, movement] of displacements) {
        if (id !== 0) assert.ok(movement > 2 * table.radius, `${table.id} ${mode} ball ${id} moved ${movement} m`);
      }
    }
  });
}

test('a square break transfers momentum across both sides of a mirrored rack', () => {
  const rack = rackBalls('eight');
  const physics = new Physics(rack);
  assert.ok(physics.shoot(0, 1));
  advanceUntil(physics, () => physics.events.firstHit !== null, 1 / 480);
  physics.advance(1 / 100);

  for (const [index, start] of rack.entries()) {
    if (start.id === 0 || start.z <= 0) continue;
    const mirrorIndex = rack.findIndex(ball => ball.x === start.x && ball.z === -start.z);
    const current = physics.balls[index];
    const mirror = physics.balls[mirrorIndex];
    near(current.x, mirror.x, 0.002);
    near(current.z, -mirror.z, 0.002);
    near(current.vx, mirror.vx, 0.1);
    near(current.vz, -mirror.vz, 0.1);
  }
});

test('aim guide reaches the pocket only when the object path is clear', () => {
  const clean = new Physics([cue(0, -0.42), ball(2, 0, 0.18)]);
  const openAim = clean.aim(Math.PI / 2);
  assert.equal(openAim.hit, 2);
  assert.equal(openAim.objectPocket, 4);
  near(openAim.objectEnd.x, 0);
  assert.ok(openAim.objectEnd.z > 0.61);

  const screened = new Physics([cue(0, -0.42), ball(2, 0, 0.18), ball(7, 0, 0.4)]);
  const screenedAim = screened.aim(Math.PI / 2);
  assert.equal(screenedAim.hit, 2);
  assert.equal(screenedAim.objectPocket, null);
  near(screenedAim.objectEnd.z, 0.4 - 2 * radius);
});

test('aim guide stops at the cushion instead of suggesting an off-line pocket', () => {
  const physics = new Physics([cue(0.16, -0.42), ball(2, 0.16, 0.18)]);
  const aim = physics.aim(Math.PI / 2);
  assert.equal(aim.objectPocket, null);
  near(aim.objectEnd.x, 0.16);
  near(aim.objectEnd.z, TABLE.width / 2 - radius);
});
