import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../src/game.js';
import * as planner from '../src/computer.js';

function corridor(offset, direction=1){
  return new Game('nine',undefined,undefined,[
    {id:0, x:-0.6*direction,z:0}, {id:1,x:0.6*direction,z:0},
    {id:2,x:-0.1*direction,z:-offset}, {id:9,x:0.03*direction,z:offset},
  ]);
}

for(const direction of [1,-1]) {
  test('two balls can jointly screen a legal target across either angle seam '+direction,()=>{
    const {physics:p}=corridor(.045,direction);
    const target=p.balls.find(b=>b.id===1);
    const center=Math.atan2(0,direction);
    for(let i=-50;i<=50;i++)assert.notEqual(p.aim(center+.0476*i/50)?.hit,1);
    assert.equal(planner.fullyCovered(p,target),true);
    p.balls.find(b=>b.id===9).pocketed=true;
    assert.equal(planner.fullyCovered(p,target),false);
  });
}
test('a thin gap and a ball beyond the object must not be scored as a snooker',()=>{
  const {physics:p}=corridor(.0572);
  const target=p.balls.find(b=>b.id===1);
  assert.equal(p.aim(0)?.hit,1);
  assert.equal(planner.fullyCovered(p,target),false);
  const far=p.balls.find(b=>b.id===9);
  far.x=.79; far.z=0;
  assert.equal(planner.fullyCovered(p,target),false);
});
const edgePots = {
  nine: [[0,0.0149,0.1108],[1,0.5075,-0.3381],[2,0.4256,0.2769],[4,0.599,0.4778],[5,0.9244,0.5351],[9,-0.0334,-0.2294]],
  eight: [[0,-1.1204,0.0608],[1,-0.6223,-0.1374],[4,-0.8541,0.3186],[8,-0.9004,0.0222],[9,-1.0055,-0.5199]],
};
for (const [mode,layout] of Object.entries(edgePots)) {
  test(mode+' club: test the pocket opening before giving up a makeable pot', t=>{
    t.mock.method(performance, 'now', () => 0);
    const g = new Game(mode, undefined, undefined, layout.map(([id,x,z])=>({id,x,z})));
    if(mode==='eight')g.match.groups=['solids','stripes'];
    const legal=g.match.targets(g.physics.balls);
    const plan=planner.planComputerShot(g,()=>.5,'club');
    g.angle=plan.angle;
    assert.ok(g.shoot(plan.power,plan.spin,0,plan.pitch));
    for(let i=0;i<240&&g.inShot;i++)g.tick(.25);
    assert.ok(!g.inShot && !g.match.ballInHand);
    assert.ok(legal.includes(g.physics.events.firstHit));
    assert.equal(g.match.turn,0);
    assert.ok(g.physics.events.pocketed.some(id=>legal.includes(id)));
  });
}
