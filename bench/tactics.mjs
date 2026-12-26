// Fixed layouts, same shot noise for both builds, actual Game adjudication.
// "Screened" means none of 101 sampled legal sightlines sees any legal target.
import assert from 'node:assert/strict';
const base = process.argv.includes('--base') ? './.baseline/src/' : '../src/';
const { Game } = await import(base + 'game.js');
const { planComputerShot } = await import(base + 'computer.js');
// For strategy comparisons, stop by simulation count, independent of machine load.
// The perf script and browser smoke always retain the real wall-clock deadline.
const fixedTrials = process.argv.includes('--fixed-trials');
if (fixedTrials) performance.now = () => 0;
const rng = n => () => ((n = (Math.imul(n, 1664525) + 1013904223) >>> 0) / 2 ** 32);
const neutral = () => 0.5;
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
  if (move.placement) assert(g.placeCue(move.placement));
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
const inspect = process.argv.includes('--find');
const reply = process.argv.includes('--reply');
const start = inspect ? 0 : 1000, n = inspect ? 80 : 120;
const totals = { eight:{}, nine:{} }, moves = [];
for (let index=start; index<start+n; index++) {
  const g = makeGame(index);
  const plan = planComputerShot(g, inspect ? neutral : rng(421 + 1051*index), 'club');
  execute(g,plan);
  const result = outcome(g);
  const tally = totals[g.match.mode];
  tally[result] = (tally[result] ?? 0)+1;
  const entry = {index,result,angle:plan.angle,power:plan.power};
  if (reply && ['open','screened'].includes(result)) {
    execute(g,planComputerShot(g, rng(1909+101*index),'club'));
    entry.opponentScored = g.match.winner === 1 || (g.match.winner == null && g.match.turn === 1);
    if (entry.opponentScored) tally.opponentScored = (tally.opponentScored ?? 0)+1;
  }
  moves.push(entry);
  if (!inspect || result !== 'open') continue;
  const initial = makeGame(index);
  const p = initial.physics;
  const targets = p.balls.filter(b => initial.match.targets(p.balls).includes(b.id));
  targets.sort((a,b) => Math.hypot(a.x-p.cue.x,a.z-p.cue.z)-Math.hypot(b.x-p.cue.x,b.z-p.cue.z));
  for (const target of targets) {
    const dx = target.x - p.cue.x, dz = target.z - p.cue.z;
    const span = Math.asin(2 * p.radius/Math.hypot(dx,dz));
    for (const fraction of [0,-.54,.54,-.85,.85]) {
      const angle = Math.atan2(dz,dx) + fraction*span;
      if (p.aim(angle)?.hit !== target.id) continue;
      for (const power of [.46,.35,.69,.30,.84]) {
        const probe = makeGame(index);
        execute(probe,{angle,power,spin:0});
        if (outcome(probe) !== 'screened') continue;
        const holds = [];
        for (const da of [-.65,.65]) for (const dp of [-.65,.65]) {
          const trial = makeGame(index);
          execute(trial,{angle:angle+da*(.64+.6*power)*.32*Math.PI/180,power:power*(1+dp*.08),spin:0});
          holds.push(outcome(trial));
        }
        if(holds.filter(s => s==='screened').length >= 2) console.log(JSON.stringify({
          index,layout:p.balls.map(({id,x,z})=>[id,x,z]),angle,power,holds,old:plan
        }));
      }
    }
  }
}
if (!inspect) console.log(JSON.stringify({base, fixedTrials, start,n,totals,moves},null,2));
