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

function spreadRack(){
  return Array.from({length:16},(_,id)=>({
    id,x:-.96+(id%4)*.55,z:-.48+Math.floor(id/4)*.3,
  }));
}

test('a settled open rack does not rescan every distant pair at 480 Hz', () => {
  const p = new Physics(spreadRack());
  assert.ok(p.shoot(0,.25));
  p.step();
  let reads=0;
  for(const b of p.balls){
    let x=b.x;
    Object.defineProperty(b,'x',{get(){reads++;return x;},set(value){x=value;}});
  }
  for(let i=0;i<8;i++)p.step();
  assert.ok(reads <= 8 * p.balls.length * 9, 'x reads: '+reads);
});

test('placing or respotting a distant ball immediately restores contact eligibility', () => {
  for (const hidden of [true,false]) {
    const p=new Physics(spreadRack());
    p.balls.at(-1).pocketed=hidden;
    p.step();
    assert.ok(p.placeBall(15,p.cue.x+2*TABLE.radius+.001,p.cue.z));
    assert.ok(p.shoot(0,.65));
    p.step();
    assert.equal(p.events.firstHit,15);
  }
});
