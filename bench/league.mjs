// Matched random streams per rack and visit. Only the planner changes.
// Freeze wall-clock deadlines here. The app and timed runs use real time.
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Game } from '../src/game.js';
import { planComputerShot as candidate } from '../src/computer.js';
const [root, task='holdout', offset, count] = process.argv.slice(2);
const { planComputerShot: original } = await import(pathToFileURL(resolve(root, 'src/computer.js')));
const start = Number(offset ?? (task==='holdout' ? 4000 : 0));
const total = Number(count ?? (task==='league' ? 60 : 360));
assert(Number.isInteger(total) && total > 0);
if (task !== 'timed') performance.now = () => 0;
const rng = n => () => ((n = (Math.imul(n, 1664525) + 1013904223) >>> 0) / 2 ** 32);
function makeGame(index) {
  const random = rng(3728 + Math.imul(index, 93253));
  const nine = index % 2;
  const balls = [];
  for (const id of nine ? [0,1,2,4,5,9] : [0,1,4,8,9]) {
    let x,z;
    do {
      x = +(2.32 * (random() - 0.5)).toFixed(4);
      z = +(1.12 * (random() - 0.5)).toFixed(4);
    } while (balls.some(b => Math.hypot(b.x-x,b.z-z) < 0.085));
    balls.push({id,x,z});
  }
  const g = new Game(nine ? 'nine' : 'eight', undefined, undefined, balls);
  if (!nine) g.match.groups = ['solids','stripes'];
  return g;
}

function execute(g, move) {
  assert(move);
  if (move.placement) assert(g.match.isBreak ? g.placeBreakCue(move.placement) : g.placeCue(move.placement));
  g.angle = move.angle;
  assert(g.shoot(move.power,move.spin,0,move.pitch));
  for (let k=0; k<240 && g.inShot; k++) g.tick(0.25);
  assert(!g.inShot);
}

function screened(g) {
  const { physics: p, cue } = g;
  const ids = g.match.targets(p.balls);
  for (const id of ids) {
    const b = p.balls.find(b => b.id === id);
    const dx = b.x - cue.x, dz = b.z - cue.z;
    const angle = Math.atan2(dz,dx), span = Math.asin(Math.min(1, 2*p.radius/Math.hypot(dx,dz)));
    for (let j=-50; j<=50; j++) {
      if (p.aim(angle + j/50.01 * span)?.hit === id) return false;
    }
  }
  return ids.length > 0;
}
function outcome(g) {
  if (g.match.winner != null) return g.match.winner === 0 ? 'win' : 'loss';
  if (g.match.ballInHand) return 'foul';
  if (!g.match.turn) return 'retained';
  return screened(g) ? 'screened' : 'open';
}

const stats = {};
function add(key, field, count=1) {
  const s=stats[key]??={};
  s[field]=(s[field]??0)+count;
}
const levels=['casual','club','pro'];
const decisive=[];
const timing=[[],[]];
for (let i=start; i<start+total; i++) {
  const mode=i%2?'nine':'eight', level=levels[Math.floor(i/2)%3];
  const key=mode+'/'+level;
  if(task==='league'){
    for (const seat of [0,1]) {
      const g=new Game(mode,undefined,rng(916721+451*i));
      const line=[[],[]];
      let turn=0;
      while(g.match.winner===null && turn<80){
        const p=g.match.turn, newPlayer=p===seat;
        const move=(newPlayer?candidate:original)(g,rng(85357 + i*190931 + turn*2953),level,line[p]);
        line[p]=move.continuation??[];
        execute(g,move);
        const id=newPlayer?'candidate':'base';
        add(key,id+'Shots');
        if(g.match.ballInHand)add(key,id+'Fouls');
        if(g.match.turn===p && g.match.winner===null)add(key,id+'Keeps');
        turn++;
      }
      add(key,g.match.winner==null?'unfinished':g.match.winner===seat?'wins':'losses');
    }
    continue;
  }
  const results=[];
  // Alternate order to balance JIT warm-up.
  for(const id of [i%2,1-i%2]){
    const g=makeGame(i);
    const clock=process.hrtime.bigint();
    const plan=[original,candidate][id](g,rng(421+1051*i),level);
    const elapsed=Number(process.hrtime.bigint()-clock)/1e6;
    if(task==='timed') timing[id].push(elapsed);
    execute(g,plan);
    const value=outcome(g);
    results[id]=value;
    const label=(id?'candidate':'base')+'/'+key;
    add(label,value);
    if(['open','screened','retained','foul'].includes(value)){
      const p=g.match.turn;
      execute(g,original(g,rng(1909+101*i),'club'));
      if(g.match.winner===p || (g.match.winner==null && g.match.turn===p))
        add(label,p===1?'opponentScores':'continues');
    }
  }
  if(results[0]!==results[1]) decisive.push([i,...results]);
}
function summary(values){
  values.sort((a,b)=>a-b);
  return [.5,.95,.99].map(p=>+values[Math.ceil(p*values.length)-1].toFixed(2));
}
console.log(JSON.stringify({task,start,total,stats,decisive,timing:task==='timed'?timing.map(summary):undefined}));
