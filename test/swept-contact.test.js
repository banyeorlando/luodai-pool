import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Physics, PHYSICS_STEP, TABLE } from '../src/physics.js';

function crossing({ velocity, overlap, side = 1, height = 0 }) {
  const halfStep = velocity * PHYSICS_STEP / 2;
  const probe = new Physics([
    { id: 0, x: -halfStep, z: 0 },
    { id: 1, x: 0, z: side * (2 * TABLE.radius - overlap) },
  ]);
  const breakShot = velocity > 6.4;
  const preview = probe.aim(0, { power: 1, breakShot });
  const contacts = [];
  probe.onContact = (a, b) => contacts.push([a.id, b?.id]);
  probe.shoot(0, 1, 0, { breakShot });
  probe.cue.height = height;
  probe.step();
  return { probe, preview, contacts, object: probe.balls[1] };
}

for (const velocity of [6.4, 12.4]) {
  test('a thin cut between samples registers once at ' + velocity + ' m/s', () => {
    for (const side of [1, -1]) {
      const { probe, preview, contacts, object } = crossing({ velocity, side, overlap: 0.0002 });
      assert.equal(preview.hit, 1);
      assert.equal(probe.events.firstHit, 1);
      assert.deepEqual(contacts, [[0, 1]]);
      assert.ok(side * object.vz > 0);
      assert.ok(Math.abs(Math.hypot(object.vx, object.vz) - preview.objectSpeed) < 0.002);
      assert.ok(Math.hypot(probe.cue.x - object.x, probe.cue.z - object.z) >= 2 * TABLE.radius);
      probe.step();
      assert.equal(contacts.length, 1);
    }
  });
}

test('a tangent, a near miss and an overflight impart no impulse', () => {
  for (const [overlap, height] of [[0,0], [-0.0001,0], [0.0002,0.012]]) {
    const { probe, contacts, object } = crossing({ velocity: 12.4, overlap, height });
    assert.equal(probe.events.firstHit, null);
    assert.equal(object.vz, 0);
    assert.deepEqual(contacts, []);
  }
});
