import assert from 'node:assert/strict';
import { Physics as Before } from './.baseline/src/physics.js';
import { Physics, PHYSICS_STEP as dt, TABLE } from '../src/physics.js';
import { rackBalls } from '../src/rules.js';
import { withTableResponse, withPocketMouths } from '../src/table.js';

function thinCuts(Engine) {
  let expected = 0, detected = 0, controls = 0, falseHits = 0, duplicates = 0, maxSpeedError = 0;
  const diameter = 2 * TABLE.radius;
  for (const brk of [false,true]) for (const power of [0.4,0.7,1]) for (const side of [-1,1]) {
    const travel = dt * (brk ? 12.4 : 6.4) * power ** 1.25;
    for (let phase = 1; phase < 20; phase++) for (const mm of [-.1,0,.002,.01,.05,.2,.7]) {
      const start = travel * phase / 20;
      const z = side * (diameter - mm/1000);
      if (Math.hypot(Math.min(start,travel-start),z) <= diameter) continue;
      const p = new Engine([{id:0,x:-start,z:0},{id:1,x:0,z}]);
      const aim = p.aim(0,{power,breakShot:brk});
      assert.equal(aim.hit, mm > 0 ? 1 : null);
      let contacts = 0;
      p.onContact = () => contacts++;
      p.shoot(0,power,0,{breakShot:brk});
      p.step();
      const hit = p.events.firstHit === 1;
      const b = p.balls[1];
      if (mm > 0) {
        expected++;
        if (hit) {
          detected++;
          assert(side*b.vz > 0);
          maxSpeedError = Math.max(maxSpeedError,Math.abs(aim.objectSpeed-Math.hypot(b.vx,b.vz)));
        }
      } else {
        controls++;
        falseHits += Number(hit);
      }
      p.step();
      if (contacts > 1) duplicates++;
    }
  }
  return { expected,detected,controls,falseHits,duplicates, maxSpeedError: detected ? maxSpeedError : null };
}
const seed = 372811;
const rng = n => () => ((n = (Math.imul(n,1664525)+1013904223)>>>0) / 2**32);
function breakShot(Engine,index,hz) {
  const random = rng(seed+index*997);
  const table = withTableResponse(withPocketMouths(TABLE, 76 + index%30, 105-index%30), {
    rolling: [.12,.23,.38][index%3], cushion: [.65,.8,.98][index%3],
  });
  const rack = rackBalls(index%2 ? 'nine' : 'eight',table,random);
  const p = new Engine(rack,table);
  const angle = (random()-.5)*.022;
  const spin = {x:(random()-.5)*.7,y:(random()-.5)*1.4};
  assert(p.shoot(angle,.78+.22*random(),spin,{ breakShot:true }));
  for(let k=0; k<hz*60 && p.moving; k++) p.advance(1/hz);
  assert(!p.moving,'timeout '+index);
  for(const b of p.balls) for (const key of ['x','z','height','vx','vy','vz','wx','wy','wz']) {
    assert(Number.isFinite(b[key]), 'non-finite ' + key + ' at ' + index);
  }
  return [p.events, p.balls.map(({id,x,z,pocketed,offTable}) => [id,x,z,pocketed,offTable])];
}
const before = thinCuts(Before), after = thinCuts(Physics);
console.log(JSON.stringify({ before, after }));
assert.equal(after.expected,after.detected);
assert.equal(after.falseHits+after.duplicates,0);
const changes = [];
for (let i=0; i<120; i++) {
  const baseline = breakShot(Before,i,60), next = breakShot(Physics,i,60);
  assert.deepEqual(next,breakShot(Physics,i,144),'rate dependence '+i);
  if (JSON.stringify(baseline)!==JSON.stringify(next)) changes.push(i);
}
console.log(JSON.stringify({ seed, racks:120, hz:[60,144], finiteAndSettled:120, changes }));
