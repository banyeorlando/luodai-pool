import assert from 'node:assert/strict';
import { test } from 'node:test';
import { approachDistance, railPosition, railWalk, shortestWalk, standingFrame } from '../src/walk-view.js';
import { TABLES } from '../src/table.js';

test('the standing track runs outside all four rails at the same pace through the corners', () => {
  for (const table of Object.values(TABLES)) {
    const path = railWalk(table);
    const step = path.length / 640;
    for (let distance = 0; distance < path.length; distance += step) {
      const point = railPosition(path, distance);
      const clearance = Math.hypot(
        Math.max(0, Math.abs(point.x) - table.outerLength / 2),
        Math.max(0, Math.abs(point.z) - table.outerWidth / 2),
      );
      assert.ok(clearance > 0.38 && clearance < 0.46);
      const next = railPosition(path, distance + step);
      assert.ok(Math.abs(Math.hypot(point.x - next.x, point.z - next.z) - step) < 0.00004);
    }
    for (const meters of [-0.02, 0, 1.1, path.length - 0.02]) {
      const position = railPosition(path, meters);
      const afterLap = railPosition(path, meters + path.length);
      assert.ok(Math.hypot(position.x - afterLap.x, position.z - afterLap.z) < 1e-10);
    }
    assert.ok(Math.abs(shortestWalk(path, path.length - 0.1, 0.1) - 0.2) < 1e-10);
  }
});

test('walking starts at the rail behind the same shot on every side', () => {
  const path = railWalk(TABLES.duya);
  const cue = { x: -0.21, z: 0.18 };
  for (let run = 0; run < 128; run++) {
    const angle = run / 64 * Math.PI;
    const point = railPosition(path, approachDistance(path, cue, angle));
    const dx = point.x - cue.x;
    const dz = point.z - cue.z;
    const alignment = (-dx * Math.cos(angle) - dz * Math.sin(angle)) / Math.hypot(dx, dz);
    assert.ok(alignment > 0.995);
    assert.ok(Math.abs(point.x) > TABLES.duya.outerLength / 2 || Math.abs(point.z) > TABLES.duya.outerWidth / 2);
  }
});

test('head tilt and focus change the gaze from a steady standing eye', () => {
  const path = railWalk(TABLES.duya);
  const distance = 1.4;
  const focus = { x: 0.25, y: TABLES.duya.radius, z: -0.12 };
  const view = standingFrame(path, 0.85, { distance, focus });
  const down = standingFrame(path, 0.85, { distance, focus, tilt: -0.2 });
  const left = standingFrame(path, 0.85, { distance, focus: { ...focus, x: -0.25 } });
  assert.ok(view.eye.y >= 0.8 && view.eye.y <= 0.95);
  assert.deepEqual(view.eye, down.eye);
  assert.deepEqual(view.eye, left.eye);
  assert.ok(down.target.y < view.target.y);
  assert.ok(left.target.x < view.target.x);
  const extreme = standingFrame(path, 0.85, { distance, tilt: -10 });
  assert.ok(Math.hypot(extreme.eye.x - extreme.target.x, extreme.eye.z - extreme.target.z) > 0.18);
});

test('lowering the eye provides a rail-level side view from the same station', () => {
  const path = railWalk(TABLES.duya);
  const standing = standingFrame(path, 1.6, { distance: 0.48 });
  const crouched = standingFrame(path, 1.6, { distance: 0.48, crouch: 1 });
  assert.equal(crouched.eye.x, standing.eye.x);
  assert.equal(crouched.eye.z, standing.eye.z);
  assert.ok(standing.eye.y - crouched.eye.y > 0.45);
  assert.ok(crouched.eye.y > 0.21 && crouched.eye.y < 0.39);
});
