import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Physics, TABLE } from '../src/physics.js';
import { rackBalls } from '../src/rules.js';

class CountedPhysics extends Physics {
  checks = 0;
  collideBalls(...args) {
    this.checks++;
    return super.collideBalls(...args);
  }
}

test('a free approach to a stationary rack needs no pair solver calls', () => {
  const p = new CountedPhysics(rackBalls('eight'));
  p.shoot(0, 0.95, 0, { breakShot: true });
  p.advance(0.05);
  assert.equal(p.events.firstHit, null);
  assert.equal(p.checks, 0);
  p.advance(0.15);
  assert.equal(p.events.firstHit, 1);
});

test('one nearby pair with no contact needs at most one narrow check, not three passes', () => {
  const p = new CountedPhysics([
    { id: 0, x: 0, z: 0 },
    { id: 1, x: 2 * TABLE.radius + 0.01, z: 0 },
    { id: 2, x: 0.75, z: -0.4 },
  ]);
  p.shoot(0, 0.4);
  p.step();
  assert.equal(p.events.firstHit, null);
  assert.ok(p.checks <= 1, 'pair solver calls: ' + p.checks);
});
