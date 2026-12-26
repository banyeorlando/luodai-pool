// Quantify the default table without inferring measurements of a particular real table.
import assert from 'node:assert/strict';
async function probe(base) {
  const { runTableProbe } = await import(base+'table-lab.js');
  const { Physics,TABLE,PHYSICS_STEP } = await import(base+'physics.js');
  const response = Object.fromEntries(['roll','cushion','drop'].map(kind => [kind, runTableProbe(TABLE,kind).value]));
  const english = [-1,1].map(x => {
    const p = new Physics([{id:0,x:0.75,z:0}]);
    p.shoot(0,.66,{x,y:0});
    for (let n=0; n<1000 && p.cue.vx>0; n++) p.advance(PHYSICS_STEP);
    assert(p.cue.vx < 0);
    return p.cue.vz;
  });
  const fullHitTravel = [-1,0,1].map(y => {
    const p = new Physics([{id:0,x:-.6,z:0},{id:1,x:-.45,z:0}]);
    p.shoot(0,.58,{x:0,y});
    for (let n=0; n<1000 && !p.events.firstHit; n++) p.advance(PHYSICS_STEP);
    assert.equal(p.events.firstHit,1);
    const x = p.cue.x;
    p.advance(.25);
    return p.cue.x-x;
  });
  return {response,english,fullHitTravel};
}
const old = await probe('./.baseline/src/');
const current = await probe('../src/');
assert.deepEqual(current,old);
console.log(JSON.stringify({old,current},null,2));
