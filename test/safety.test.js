import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planComputerShot } from '../src/computer.js';
import { Game } from '../src/game.js';

const cases = {
  eight: [[0,0.2617,0.0808],[1,-0.6344,0.0063],[4,-0.3422,0.5259],[8,-0.8162,-0.1139],[9,1.0283,0.1032]],
  nine: [[0,-0.222,-0.1972],[1,1.0222,-0.0457],[2,0.5956,0.0782],[4,0.1164,0.2534],[5,0.409,-0.3471],[9,0.1615,-0.4178]],
};

for (const [mode, layout] of Object.entries(cases)) {
  test(mode + ': prefer a legal safety that covers the entire next target', t => {
    // Hold the wall clock fixed so CPU contention cannot reduce search depth.
    // The production cap of 130 actual simulations still applies.
    t.mock.method(performance, 'now', () => 0);
    const game = new Game(mode, undefined, undefined, layout.map(([id,x,z]) => ({ id,x,z })));
    if (mode === 'eight') game.match.groups = ['solids', 'stripes'];
    const legal = game.match.targets(game.physics.balls);
    const plan = planComputerShot(game, () => 0.5, 'club');
    game.angle = plan.angle;
    assert.ok(game.shoot(plan.power, plan.spin, 0, plan.pitch));
    for (let k = 0; k < 1200 && game.inShot; k++) game.tick(1/60);
    assert.equal(game.inShot, false);
    assert.ok(legal.includes(game.physics.events.firstHit));
    assert.ok(game.physics.events.railAfterContact);
    assert.equal(game.match.turn, 1);
    assert.equal(game.match.ballInHand, false);
    assert.deepEqual(game.physics.events.pocketed, []);
    const targetId = mode === 'eight' ? 9 : 1;
    assert.deepEqual(game.match.targets(game.physics.balls), [targetId]);
    const ball = game.physics.balls.find(b => b.id === targetId);
    const dx = ball.x - game.cue.x, dz = ball.z - game.cue.z;
    const center = Math.atan2(dz, dx);
    const halfWidth = Math.asin(2 * game.table.radius / Math.hypot(dx,dz));
    // Check the live aim solver independently, including both edges.
    for (let i = -50; i <= 50; i++) {
      const hit = game.physics.aim(center + halfWidth * i / 50.01)?.hit;
      assert.notEqual(hit, targetId, 'opponent has a direct hit at sample ' + i);
    }
  });
}
