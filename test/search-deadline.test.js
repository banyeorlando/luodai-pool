import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planComputerShot } from '../src/computer.js';
import { Game } from '../src/game.js';
import { Physics } from '../src/physics.js';

for (const mode of ['eight', 'nine']) {
  for (const [limit, scenario] of [
    [2, 'keep a known win when the deadline interrupts tolerance checks'],
    [6, 'use the last four trials to check the winning pot before a safety'],
  ]) {
    test(mode + ': ' + scenario, t => {
      const game = new Game(mode, undefined, undefined, [
        { id: 0, x: 0.12, z: 0.1 },
        { id: mode === 'nine' ? 9 : 8, x: 0, z: 0.425 },
      ]);
      // Keep the solver real. After an attack and a safety, the worker has
      // consumed half its time. Only the clock changes at the deadline.
      const shoot = t.mock.method(Physics.prototype, 'shoot');
      t.mock.method(performance, 'now', () => {
        const count = shoot.mock.callCount();
        return count >= limit ? 900 : count >= 2 ? 400 : 0;
      });
      const plan = planComputerShot(game, () => 0.5, 'club');
      assert.equal(shoot.mock.callCount(), limit);
      game.angle = plan.angle;
      assert.ok(game.shoot(plan.power, plan.spin, 0, plan.pitch));
      for (let frame = 0; frame < 1200 && game.inShot; frame++) game.tick(1 / 60);
      assert.equal(game.match.winner, 0);
    });
  }
}
