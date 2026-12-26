// Run in a separate process for each tree. Never read the user's live folder.
import assert from 'node:assert/strict';
import os from 'node:os';
import { createHash } from 'node:crypto';
const base = process.argv.includes('--base') ? './.baseline/src/' : '../src/';
const { Game } = await import(base + 'game.js');
const { Physics } = await import(base + 'physics.js');
const { rackBalls } = await import(base + 'rules.js');
const { planComputerShot } = await import(base + 'computer.js');
const seed = 2601226;
const rng = n => () => ((n = (Math.imul(n, 1664525) + 1013904223) >>> 0) / 2 ** 32);
const mode = i => i % 2 ? 'nine' : 'eight';
const layout = i => rackBalls(mode(i), undefined, rng(seed + i % 8));
const center = { x: 0, y: 0 };
function physics(i) {
  const p = new Physics(layout(i));
  assert(p.shoot((i % 8 - 3.5) * 0.001, 0.94, center, { breakShot: true }));
  for (let k = 0; k < 240 && p.moving; k++) p.advance(0.25);
  assert(!p.moving);
  return [p.events, p.balls.map(b => [b.x, b.z, b.height])];
}
function guide(i) {
  const rack = layout(i);
  // An open table with a full complement of balls, mostly at rest.
  rack.slice(1).forEach((ball, k) => {
    ball.x = -0.35 + (k % 5) * 0.31;
    ball.z = -0.38 + Math.floor(k / 5) * 0.38;
  });
  const g = new Game(mode(i), undefined, undefined, rack);
  g.angle = (i % 8 - 3.5) * 0.03;
  const it = g.traceGuide(0.43, { x: 0.23, y: -0.25 });
  let result;
  do result = it.next(); while (!result.done);
  assert(result.value?.hit || result.value?.stop || result.value?.cuePocket != null);
  return result.value;
}
function ai(i) {
  const nine = i % 2;
  const points = nine
    ? [[0,-0.7,-0.37],[1,0.84,-0.42],[9,-0.2,-0.327]]
    : [[0,-1.0631,0.3115],[1,0.6489,0.2574],[9,0.44,-0.5044],[10,0.9519,0.3825],[8,-0.1238,0.493]];
  const g = new Game(mode(i), undefined, undefined, points.map(([id,x,z]) => ({ id,x,z })));
  if (!nine) g.match.groups = ['solids', 'stripes'];
  return planComputerShot(g, rng(seed + i % 8), 'club');
}
const frames = [];
function live(i, timed) {
  const g = new Game(mode(i), undefined, rng(seed + i % 8));
  g.angle = (i % 8 - 3.5) * 0.001;
  assert(g.shoot(0.94, center));
  for (let k = 0; k < 3600 && g.inShot; k++) {
    const start = performance.now();
    g.tick(1/60);
    if (timed) frames.push(performance.now() - start);
  }
  assert(!g.inShot);
  return [g.physics.events, g.physics.balls.map(b => [b.x, b.z, b.height])];
}
function stats(ms) {
  ms.sort((a,b) => a-b);
  const at = p => +ms[Math.ceil(ms.length * p) - 1].toFixed(6);
  const sum = ms.reduce((a,b) => a+b);
  return { n: ms.length, p50: at(.5), p95: at(.95), p99: at(.99), max: at(1), perSec: +(1000 * ms.length / sum).toFixed(2) };
}
const hash = v => createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0,16);
const report = { base, seed, node: process.version, cpu: os.cpus()[0].model, latency: 'ms' };
for (const [name, run, n] of [['physics',physics,120],['guide',guide,120],['live',live,104],['ai',ai,104]]) {
  const count = process.argv.includes('--profile') ? 16 : n;
  const values = new Map(), times = [];
  for (let k = 0; k < 8; k++) run(k,false);
  const cpu = process.cpuUsage();
  for (let i = 0; i < count; i++) {
    const start = performance.now();
    const v = run(i, true);
    times.push(performance.now() - start);
    const key = i % 8;
    if (!values.has(key)) values.set(key, new Set());
    values.get(key).add(hash(v));
  }
  const usage = process.cpuUsage(cpu);
  report[name] = { ...stats(times), cpuMs: (usage.user+usage.system)/1000,
    hashes: [...values.values()].map(s => [...s]) };
}
report.tick = { ...stats(frames), overBudget: frames.filter(t => t > 1000/60).length };
report.peakRssKiB = process.resourceUsage().maxRSS;
console.log(JSON.stringify(report,null,2));
