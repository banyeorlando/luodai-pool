import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planComputerShot } from '../src/computer.js';
import { Game } from '../src/game.js';
import { Physics } from '../src/physics.js';

for (const mode of ['eight', 'nine']) {
  test(mode + ': a deadline between trials keeps a known win over an untested safety', t => {
    const game = new Game(mode, undefined, undefined, [
      { id: 0, x: 0.12, z: 0.1 },
      { id: mode === 'nine' ? 9 : 8, x: 0, z: 0.425 },
    ]);
    // Allow one attack and one safety to finish with the real solver. A stalled
    // worker resumes after its deadline, before any tolerance probes can run.
    const shoot = t.mock.method(Physics.prototype, 'shoot');
    t.mock.method(performance, 'now', () => shoot.mock.callCount() >= 2 ? 900 : 0);
    const plan = planComputerShot(game, () => 0.5, 'club');
    assert.equal(shoot.mock.callCount(), 2);
    game.angle = plan.angle;
    assert.ok(game.shoot(plan.power, plan.spin, 0, plan.pitch));
    for (let frame = 0; frame < 1200 && game.inShot; frame++) game.tick(1 / 60);
    assert.equal(game.match.winner, 0);
  });
}
