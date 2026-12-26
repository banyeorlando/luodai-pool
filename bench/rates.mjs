// Re-run each break at both display rates and against an external checkout.
// Compare the complete state, orientation, adjudication and replay samples.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Game } from '../src/game.js';
const { Game: Before } = await import(pathToFileURL(resolve(process.argv[2], 'src/game.js')));
const n = Number(process.argv[3] ?? 256);
const rng = n => () => ((n = (Math.imul(n, 1664525) + 1013904223) >>> 0) / 2 ** 32);
const digest = createHash('sha256');
function run(Engine, index, rate) {
  const random = rng(551239+index);
  const g = new Engine(index%2 ? 'nine' : 'eight', undefined, random);
  g.angle=(random()-.5)*.052;
  const spin={x:(random()-.5)*.6, y:(random()-.5)*.7};
  assert.ok(g.shoot(.68+random()*.32,spin));
  for(let i=0;g.inShot&&i<rate*60;i++) g.tick(1/rate);
  assert.equal(g.inShot,false);
  const {balls,events}=g.physics;
  for(const b of balls) assert.ok([b.x,b.z,b.height,...b.orientation].every(Number.isFinite));
  const replay=createHash('sha256').update(JSON.stringify(g.lastReplay)).digest('hex');
  return {balls,events,match:{...g.match},replay};
}
for(let i=0;i<n;i++){
  const a=run(Before,i,60);
  for (const hz of [60,144]){
    const b=run(Game,i,hz);
    assert.deepEqual(b,a,'case '+i+' at '+hz+' Hz');
  }
  digest.update(JSON.stringify(a));
}
console.log(JSON.stringify({layouts:n,runs:3*n,digest:digest.digest('hex')}));
