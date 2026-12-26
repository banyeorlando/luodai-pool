import { settleShot } from './game.js';
import { launchAngle, normalizeSpin, Physics, strikePitch } from './physics.js';
import { Match } from './rules.js';
import { breakLineX } from './table.js';

const CENTER = Object.freeze({ x: 0, y: 0 });
const BANK_RAIL_MARGIN = 0.006;
const STROKE_CHECKS = [[-0.65, -0.65], [-0.65, 0.65], [0.65, -0.65], [0.65, 0.65]];
const LINE_MIN_HOLDS = 3;
const LEVELS = {
  casual: { depth: 1, width: 1, paths: 3, variants: 4, simulations: 40, budgetMs: 400, aimDegrees: 0.55, paceError: 0.12 },
  club: { depth: 3, width: 3, paths: 5, variants: 7, simulations: 130, budgetMs: 800, aimDegrees: 0.32, paceError: 0.08 },
  pro: { depth: 5, width: 5, paths: 7, variants: 10, simulations: 360, budgetMs: 1_350, aimDegrees: 0.18, paceError: 0.05 },
};
const STROKES = [
  [0, 0], [0.10, 0], [-0.055, 0], [0.05, 0.72], [0.05, -0.72],
  [0.20, 0], [0.17, 0.72], [0.17, -0.72], [0.29, 0.72], [-0.03, 0.72],
];
const EXPERT_STROKES = [
  [0, 0], [-0.055, 0], [0.05, 0.72], [0.05, -0.72], [0.10, 0],
  [0.075, 0.32, 0.64], [0.075, 0.32, -0.64], [0.17, 0.72], [0.17, -0.72],
  [0.20, 0], [-0.03, 0.72], [0.29, 0.72], [0.13, -0.32, 0.64], [0.13, -0.32, -0.64],
];
const distance = (from, to) => Math.hypot(to.x - from.x, to.z - from.z);
const angleTo = (from, to) => Math.atan2(to.z - from.z, to.x - from.x);

function fromRack(physics) {
  const balls = physics.balls.filter(ball => !ball.pocketed || ball.id === 0);
  return new Physics(balls, physics.table);
}

function shot(angle, power, placement = null, spin = CENTER) {
  return { angle, power, spin, placement };
}

function varyStroke(plan, settings, aim, pace) {
  const effort = 0.64 + 0.6 * plan.power + 0.28 * Math.abs(plan.spin?.x ?? 0) + 0.55 * (plan.pitch ?? 0);
  return { ...plan, angle: plan.angle + aim * effort * settings.aimDegrees * Math.PI / 180,
    power: Math.min(1, plan.power * (1 + pace * settings.paceError)) };
}

function openSpot(physics) {
  for (const x of [-physics.table.length / 4, 0, physics.table.length / 4]) {
    for (const z of [0, -physics.table.width / 4, physics.table.width / 4]) {
      if (physics.canPlace(0, x, z)) return { x, z };
      // Try between the usual placements when other balls occupy the middle of a rack.
      for (const dx of [-0.13, 0.13]) {
        if (physics.canPlace(0, x + dx, z)) return { x: x + dx, z };
      }
    }
  }
  return null;
}

function positionForPot(physics, ghost, direction, offset) {
  for (const gap of [0.16, 0.3, 0.48]) {
    const x = ghost.x - gap * direction.x - offset * direction.z;
    const z = ghost.z - gap * direction.z + offset * direction.x;
    if (physics.canPlace(0, x, z)) return { x, z };
  }
  return null;
}

function potTowards(physics, ball, goal, ballInHand, placementOffset = 0) {
  const diameter = 2 * physics.radius;
  const run = distance(ball, goal);
  if (run < diameter * 0.4) return null;
  const direction = { x: (goal.x - ball.x) / run, z: (goal.z - ball.z) / run };
  const ghost = { x: ball.x - diameter * direction.x, z: ball.z - diameter * direction.z };
  const placement = ballInHand ? positionForPot(physics, ghost, direction, placementOffset) : null;
  if (ballInHand && (!placement || !physics.placeBall(0, placement.x, placement.z))) return null;

  const travel = distance(physics.cue, ghost);
  if (travel < 0.003) return null;
  const angle = angleTo(physics.cue, ghost);
  const cut = direction.x * Math.cos(angle) + direction.z * Math.sin(angle);
  if (cut < (goal.jaw && run < 0.65 ? 0.20 : 0.27)) return null;
  const aim = physics.aim(angle);
  if (aim?.hit !== ball.id) return null;
  const clean = goal.relay ? aim.objectHit === goal.relay : aim.objectPocket === goal.pocket;
  const brush = !clean && goal.jaw && aim.objectHit === null && aim.objectPocket === null &&
    distance(aim.objectEnd, goal.jaw) < 0.098;
  if (!clean && !brush) return null;

  const targetSpeed = (Math.sqrt(2 * physics.response.rolling * run) + (brush ? 0.09 : 0.22)) / 0.71 + (goal.extraSpeed ?? 0);
  const launchSpeed = Math.hypot(targetSpeed / (cut * 0.975), Math.sqrt(0.76 * travel));
  const power = Math.min(0.91, Math.max(0.2, (launchSpeed / 6.4) ** 0.8));
  return {
    ...shot(angle, power, placement),
    ball, bearing: Math.atan2(direction.z, direction.x),
    difficulty: travel + run * 0.7 + (1 - cut) * 2 + (brush ? 0.42 : 0),
  };
}

function potShots(physics, targets, ballInHand = false, positionPlay = false, precision = false) {
  const candidates = [];
  for (const ball of targets) {
    for (const pocket of physics.pockets) {
      const { target, index, hole, nx, nz, mouth } = pocket;
      const rail = pocket.x && ['x', 'z'].find(axis => Math.abs(ball[axis] - pocket[axis]) <= physics.radius + 0.001);
      const goal = rail ? { ...target, [rail]: ball[rail], pocket: index, jaw: hole } : { ...target, pocket: index };
      for (const offset of ballInHand && positionPlay ? [0, -0.10, 0.10] : [0]) {
        const candidate = potTowards(physics, ball, goal, ballInHand, offset);
        if (candidate) candidates.push(candidate);
        else if (precision) {
          const lateral = (mouth / 2 - physics.radius) * 0.68;
          const approaches = [-lateral, lateral].map(delta => potTowards(physics, ball, {
            x: target.x + nz * delta, z: target.z - nx * delta, pocket: index, jaw: hole,
          }, ballInHand, offset)).filter(Boolean);
          approaches.sort((first, second) => first.difficulty - second.difficulty);
          if (approaches.length) candidates.push(approaches[0]);
        }
      }
    }
  }
  return candidates.sort((first, second) => first.difficulty - second.difficulty);
}

function combinationShots(physics, target, ballInHand) {
  const nine = physics.balls.find(ball => ball.id === 9 && !ball.pocketed);
  if (!nine || !target || target.id === 9) return [];
  return physics.pockets.flatMap(({ target: pocket }) => {
    const run = distance(nine, pocket);
    if (run < physics.radius) return [];
    const dx = (pocket.x - nine.x) / run;
    const dz = (pocket.z - nine.z) / run;
    const x = nine.x - 2 * physics.radius * dx;
    const z = nine.z - 2 * physics.radius * dz;
    const cut = ((x - target.x) * dx + (z - target.z) * dz) / Math.hypot(x - target.x, z - target.z);
    if (cut < 0.4) return [];
    const extraSpeed = (Math.sqrt(2 * physics.response.rolling * run) + 0.26) / cut;
    const candidate = potTowards(physics, target, { x, z, relay: 9, extraSpeed }, ballInHand);
    return candidate ? [candidate] : [];
  }).sort((first, second) => first.difficulty - second.difficulty);
}

function reboundCrossing(physics, cushion, origin, angle, depth, { power, speed }) {
  const { axis, along, edge, start, end } = cushion;
  const side = Math.sign(edge);
  const path = new Physics([{ id: 0, x: origin.x, z: origin.z }], physics.table);
  let bounces = 0;
  path.onImpact = (kind) => {
    if (kind !== 'rail') return;
    bounces += 1;
    if (Math.abs(path.cue[axis] - edge) > 2 * path.radius ||
      path.cue[along] < start - path.radius || path.cue[along] > end + path.radius)
      bounces = 2;
  };
  if (speed === undefined) path.shoot(angle, power);
  else {
    path.cue.vx = Math.cos(angle) * speed;
    path.cue.vz = Math.sin(angle) * speed;
    path.moving = true;
  }
  const step = 1 / 120;
  for (let time = 0; time < (speed === undefined ? 3 : 6) && path.moving && bounces < 2; time += step) {
    const beforeDepth = path.cue[axis];
    const beforeAlong = path.cue[along];
    path.advance(step);
    if (bounces === 1 && (beforeDepth - depth) * side > 0 && (path.cue[axis] - depth) * side <= 0) {
      const fraction = (depth - beforeDepth) / (path.cue[axis] - beforeDepth);
      return beforeAlong + fraction * (path.cue[along] - beforeAlong);
    }
  }
  return null;
}

function cushionShots(physics, targets, placement) {
  const candidates = [];
  for (const ball of targets) {
    for (const cushion of physics.cushions) {
      const { axis, along, edge, start, end } = cushion;
      const rail = edge - Math.sign(edge) * physics.radius;
      const incoming = Math.abs(physics.cue[axis] - rail);
      const outgoing = Math.abs(ball[axis] - rail);
      const travel = incoming + outgoing;
      if (incoming < physics.radius || outgoing < physics.radius) continue;
      const power = Math.min(0.88, 0.58 + travel * 0.12);
      const mirror = physics.cue[along] + (ball[along] - physics.cue[along]) * incoming / travel;
      if (mirror < start - 2 * physics.radius || mirror > end + 2 * physics.radius) continue;

      // Use the actual cushion and cloth to refine a mirrored path, including near the jaw.
      let low = start - Math.min(cushion.nearJaw.radius, physics.radius);
      let high = end + Math.min(cushion.farJaw.radius, physics.radius);
      let bounce = Math.max(low, Math.min(high, mirror));
      let angle = angleTo(physics.cue, { [axis]: rail, [along]: bounce });
      let closest = Infinity;
      for (let attempt = 0; attempt < 8; attempt++) {
        const candidate = angleTo(physics.cue, { [axis]: rail, [along]: bounce });
        const crossing = reboundCrossing(physics, cushion, physics.cue, candidate, ball[axis], { power });
        if (crossing === null) {
          const segment = Math.max(start, Math.min(end, bounce));
          if (Math.abs(segment - bounce) < 0.0001) break;
          if (bounce < start) low = bounce;
          else high = bounce;
          bounce = (bounce + segment) / 2;
          continue;
        }
        const error = ball[along] - crossing;
        if (Math.abs(error) < closest) {
          closest = Math.abs(error);
          angle = candidate;
        }
        if (closest <= physics.radius / 3) break;
        if (error > 0) low = bounce;
        else high = bounce;
        if (high - low < 0.0001) break;
        const adjusted = bounce + error * incoming / travel;
        bounce = adjusted > low && adjusted < high ? adjusted : (low + high) / 2;
      }
      for (const offset of [0, -0.017, 0.017, -0.034, 0.034]) {
        if (physics.aim(angle + offset)?.hit != null) continue;
        candidates.push({
          ...shot(angle + offset, power, placement),
          distance: travel + Math.abs(offset) * 10,
        });
      }
    }
  }
  return candidates.sort((first, second) => first.distance - second.distance);
}

function nextPotQuality(physics, targets) {
  const [best] = potShots(physics, targets);
  return best ? 1 / (1 + best.difficulty) : 0;
}

function simulate(state, candidate) {
  const physics = fromRack(state.physics);
  if (candidate.placement && !physics.placeBall(0, candidate.placement.x, candidate.placement.z)) return null;
  const breakShot = state.match.isBreak;
  const { angle, power, spin } = candidate;
  const pitch = strikePitch(physics.table, physics.cue, angle, normalizeSpin(spin), candidate.pitch);
  if (!physics.shoot(angle, power, spin, { breakShot, pitch })) return null;
  for (let elapsed = 0; elapsed < 18 && physics.moving; elapsed += 0.25) {
    physics.advance(0.25);
  }
  if (physics.moving) return null;

  const match = Object.assign(new Match(state.match.mode), state.match, {
    groups: [...state.match.groups],
  });
  settleShot(physics, match);
  return { physics, match };
}

function layoutKey({ physics, match }) {
  const { table, response } = physics;
  const balls = physics.balls.filter(ball => !ball.pocketed).map(({ id, x, z }) => [id, x, z]);
  return JSON.stringify([
    table.id, table.length, table.width, table.outerLength, table.outerWidth, table.radius, table.cornerMouth, table.sideMouth,
    response.rolling, response.cushion, response.bed,
    match.mode, match.turn, match.groups, match.isBreak, match.ballInHand, match.winner, balls,
  ]);
}

function winningLine(parent, shot, next) {
  const replay = [{ shot, from: layoutKey(parent.next), to: layoutKey(next) }];
  for (let node = parent; node.parent; node = node.parent) {
    replay.push({ shot: node.shot, from: layoutKey(node.parent.next), to: layoutKey(node.next) });
  }
  const [current, ...continuation] = replay.reverse();
  return continuation.length ? { ...current.shot, continuation } : current.shot;
}

function resumeLine(game, [current, ...continuation]) {
  if (!current || current.from !== layoutKey(game)) return null;
  const next = simulate(game, current.shot);
  if (!next || current.to !== layoutKey(next)) return null;
  return continuation.length ? { ...current.shot, continuation } : current.shot;
}

function openingShot(physics, head, random) {
  const x = breakLineX(physics.table) - 0.04;
  const z = (random() - 0.5) * physics.table.width * 0.55;
  const placement = physics.canPlace(0, x, z) ? { x, z } : null;
  return shot(angleTo(placement ?? physics.cue, head), 0.90 + 0.08 * random(), placement);
}

function scoreShot(state, next, candidate, expert) {
  if (!next) return -100;
  const { match, physics } = next;
  if (match.winner !== null) return match.winner === state.match.turn ? 1_000 : -1_000;
  if (match.ballInHand) return -20;
  const legal = match.targets(physics.balls);
  const targets = physics.balls.filter(ball => legal.includes(ball.id));
  const position = nextPotQuality(physics, targets);
  // Keep promising positions in the search long enough to try the actual combination.
  const combination = expert && match.mode === 'nine' && combinationShots(physics, targets[0], false).length > 0;
  const pace = candidate.power * 0.08;
  if (match.turn !== state.match.turn) return 4 - 3 * position - pace - (combination ? 0.88 : 0);
  const pots = physics.events.pocketed.length;
  let shape = 0;
  if (expert && match.mode === 'eight') {
    const black = physics.balls.find(ball => ball.id === 8 && !ball.pocketed);
    if (black && physics.pockets.some(pocket => physics.hasPocketPath(black, pocket))) shape = 0.52;
  }
  if (combination) shape += 0.88;
  return 10 + 2 * position + 0.22 * pots + shape - pace;
}

function adjustPot(physics, candidate, pace, vertical, horizontal = 0) {
  const power = Math.min(1, Math.max(0.14, candidate.power + pace));
  const spin = horizontal || vertical ? { x: horizontal, y: vertical } : CENTER;
  const correction = horizontal ? -launchAngle(0, spin) : 0;
  const move = shot(candidate.angle + correction, power, candidate.placement, spin);
  const { ball, bearing, placement } = candidate;
  if (placement && !physics.placeBall(0, placement.x, placement.z)) return move;
  for (let attempt = 0; attempt < 2; attempt++) {
    const aim = physics.aim(move.angle, move);
    if (aim?.hit !== ball.id || !aim.objectDirection) break;
    const { x, z } = aim.objectDirection;
    const delta = bearing - Math.atan2(z, x);
    const error = Math.atan2(Math.sin(delta), Math.cos(delta));
    if (Math.abs(error) < 0.0003) break;
    const normal = Math.atan2(ball.z - aim.z, ball.x - aim.x) + error;
    move.angle = correction + angleTo(physics.cue, {
      x: ball.x - 2 * physics.radius * Math.cos(normal),
      z: ball.z - 2 * physics.radius * Math.sin(normal),
    });
  }
  return move;
}

function banksToTest(physics, targets) {
  const { cue, radius } = physics;
  const routes = [];
  for (const ball of targets) {
    for (const cushion of physics.cushions) {
      const { axis, along, edge, start, end } = cushion;
      const rail = edge - Math.sign(edge) * radius;
      const incoming = (rail - ball[axis]) * Math.sign(edge);
      if (incoming < BANK_RAIL_MARGIN) continue;
      for (const pocket of physics.pockets) {
        const outgoing = Math.abs(pocket[axis] - rail);
        if (outgoing < 0.26) continue;
        const mirror = ball[along] + (pocket[along] - ball[along]) * incoming / (incoming + outgoing);
        if (mirror < start + BANK_RAIL_MARGIN || mirror > end - BANK_RAIL_MARGIN) continue;
        const bounce = { [axis]: rail, [along]: mirror };
        const run = distance(ball, bounce);
        const bearing = angleTo(ball, bounce);
        const ghost = { x: ball.x - 2 * radius * Math.cos(bearing), z: ball.z - 2 * radius * Math.sin(bearing) };
        const cut = Math.cos(angleTo(cue, ghost) - bearing);
        if (cut < 0.44) continue;
        const aim = physics.aim(angleTo(cue, ghost));
        if (aim?.hit !== ball.id || aim.objectHit !== null || distance(aim.objectEnd, bounce) > radius * 1.7) continue;
        const after = distance(bounce, pocket);
        const score = distance(cue, ghost) * 0.31 + run + after + (1 - cut) * 1.35;
        routes.push({ ball, pocket, cushion, rail, mirror, incoming, outgoing, run, after, score });
      }
    }
  }
  return routes.sort((a, b) => a.score - b.score).slice(0, 7);
}

function bankBearing(physics, route, speed) {
  const { cushion, ball, pocket, rail, mirror, incoming, outgoing } = route;
  const { axis, along, start, end, edge } = cushion;
  const sign = Math.sign(edge);
  const depth = pocket[axis] + sign * Math.min(0.038, outgoing * 0.16);
  const fraction = (depth - rail) / (pocket[axis] - rail);
  let left = Math.max(start + BANK_RAIL_MARGIN, mirror - 0.18);
  let right = Math.min(end - BANK_RAIL_MARGIN, mirror + 0.18);
  let bounce = mirror;
  let best = null;
  let closest = 0.038;
  for (let attempt = 0; attempt < 8; attempt++) {
    const bearing = angleTo(ball, { [axis]: rail, [along]: bounce });
    const crossing = reboundCrossing(physics, cushion, ball, bearing, depth, { speed });
    if (crossing === null) break;
    const desired = bounce + fraction * (pocket[along] - bounce);
    const error = crossing - desired;
    if (Math.abs(error) < closest) {
      closest = Math.abs(error);
      best = bearing;
    }
    if (closest <= 0.002) break;
    if (error > 0) right = bounce;
    else left = bounce;
    const next = bounce - error * incoming / (incoming + outgoing);
    bounce = next > left && next < right ? next : (left + right) / 2;
  }
  return best;
}

function makeBankShot(physics, ball, bearing, objectSpeed) {
  const radius = physics.radius;
  const ghost = { x: ball.x - 2 * radius * Math.cos(bearing), z: ball.z - 2 * radius * Math.sin(bearing) };
  const angle = angleTo(physics.cue, ghost);
  const cut = Math.cos(angle - bearing);
  if (cut < 0.44) return null;
  const launch = Math.hypot(objectSpeed / (cut * 0.975), Math.sqrt(0.76 * distance(physics.cue, ghost)));
  const route = { angle, power: Math.min(0.98, (launch / 6.4) ** 0.8), ball, bearing, placement: null };
  for (let iteration = 0; iteration < 5; iteration++) {
    const move = adjustPot(physics, route, 0, 0);
    const aim = physics.aim(move.angle, move);
    if (aim?.hit !== ball.id || !aim.objectSpeed) return null;
    const ratio = objectSpeed / aim.objectSpeed;
    if (Math.abs(ratio - 1) < 0.009) return move;
    route.power = Math.min(0.98, route.power * ratio ** 0.75);
  }
  const move = adjustPot(physics, route, 0, 0);
  const actual = physics.aim(move.angle, move);
  return actual?.objectSpeed >= objectSpeed * 0.93 ? move : null;
}

function* bankOptions(physics, targets, limit = 7) {
  for (const route of banksToTest(physics, targets).slice(0, limit)) {
    const { ball, run, after } = route;
    const minimum = (Math.sqrt(2 * physics.response.rolling * (run + after / 0.72 ** 2)) + 0.32) / 0.71;
    for (const pace of [0, 0.4, 0.8]) {
      const speed = minimum + pace;
      const bearing = bankBearing(physics, route, speed);
      if (bearing === null) continue;
      const candidate = makeBankShot(physics, ball, bearing, speed);
      if (candidate) yield candidate;
    }
  }
}

function attackOptions(state, physics, targets, settings, depth, expert = false) {
  const { mode, ballInHand } = state.match;
  let direct = potShots(physics, targets, ballInHand, settings.depth > 1, expert);
  // Try the shoulders of the pocket only if the centre has no route.
  // These candidates compete with safeties under the same shot and noise budget.
  const blocked = !direct.length && settings === LEVELS.club && !depth;
  if (blocked) {
    direct = potShots(physics, targets, ballInHand, true, true);
  }
  const combinations = mode === 'nine' ? combinationShots(physics, targets[0], ballInHand) : [];
  const pots = [...combinations.slice(0, 2), ...direct.slice(0, depth ? 3 : settings.paths)];
  const strokes = expert ? (depth ? EXPERT_STROKES.slice(0, 9) : EXPERT_STROKES)
    : STROKES.slice(0, depth ? Math.min(8, settings.variants) : settings.variants);
  const moves = strokes.flatMap(([pace, vertical, horizontal], index) =>
    pots.flatMap(candidate => {
      const adjusted = adjustPot(physics, candidate, pace, vertical, horizontal);
      return (!expert || index === 0) && Math.abs(adjusted.angle - candidate.angle) > 0.00035
        ? [adjusted, { ...adjusted, angle: candidate.angle }]
        : [adjusted];
    }));
  if (blocked && !ballInHand) moves.push(...bankOptions(physics, targets, 1));
  return moves;
}

function distinctLeaves(leaves, width, trackPositions = false) {
  const seen = new Set();
  return leaves.sort((first, second) => second.total - first.total).filter(({ next }) => {
    const { cue, balls } = next.physics;
    const active = balls.filter(ball => ball.id !== 0 && !ball.pocketed).map(({ id, x, z }) =>
      trackPositions ? `${id}.${Math.round(x / 0.055)}.${Math.round(z / 0.055)}` : id).join(',');
    const key = `${active}:${Math.round(cue.x / 0.055)}:${Math.round(cue.z / 0.055)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, width);
}

function defensiveShots(physics, targets, ids, placement) {
  if (placement) physics.placeBall(0, placement.x, placement.z);
  const direct = [];
  for (const target of targets) {
    const angle = angleTo(physics.cue, target);
    const edge = Math.asin(Math.min(1, 2 * physics.radius / distance(physics.cue, target)));
    for (const fraction of [0, -0.54, 0.54, -0.85, 0.85]) {
      const cut = angle + edge * fraction;
      if (ids.includes(physics.aim(cut)?.hit)) direct.push(cut);
    }
  }
  return direct.slice(0, 10).flatMap(angle => [0.46, 0.35, 0.69, 0.30, 0.84].map(power =>
    shot(angle, power, placement)));
}

function canWinByPottingOnlyTarget(match, targets) {
  return targets.length === 1 && targets[0].id === (match.mode === 'eight' ? 8 : 9);
}

function opponentRisk(state, tryShot, spentBudget, includeBanks = false) {
  const { match } = state;
  const physics = fromRack(state.physics);
  const legal = match.targets(physics.balls);
  const targets = physics.balls.filter(ball => legal.includes(ball.id));
  const attacks = attackOptions(state, physics, targets, LEVELS.casual, 0).slice(0, 8);
  const contacts = defensiveShots(physics, targets, legal, null);
  const shots = attacks.concat(contacts.length ? contacts.slice(0, 12) :
    cushionShots(physics, targets.slice(0, 2), null).slice(0, 7));
  const banks = includeBanks || canWinByPottingOnlyTarget(match, targets) ? bankOptions(physics, targets) : [];
  let risk = 0;
  for (const attempts of [shots, banks]) {
    if (spentBudget()) break;
    for (const shot of attempts) {
      if (spentBudget()) return risk;
      const { score } = tryShot(state, shot);
      if (score >= 1_000) return 3.5;
      if (score >= 10) risk = Math.max(risk, 1.45 + (score - 10) * 0.48);
    }
  }
  return risk;
}

function* jumpOptions(physics, targets) {
  const pots = [];
  const straight = [];
  const { cue, radius } = physics;
  for (const ball of targets.slice(0, 3)) {
    const span = distance(cue, ball);
    if (span < 0.18 || span > 1.9) continue;
    straight.push({ ball, angle: angleTo(cue, ball) });
    for (const { target: pocket } of physics.pockets) {
      const run = distance(ball, pocket);
      if (run <= radius) continue;
      const direction = { x: (pocket.x - ball.x) / run, z: (pocket.z - ball.z) / run };
      const ghost = { x: ball.x - 2 * radius * direction.x, z: ball.z - 2 * radius * direction.z };
      const angle = angleTo(cue, ghost);
      const cut = direction.x * Math.cos(angle) + direction.z * Math.sin(angle);
      if (cut >= 0.48) pots.push({ ball, angle, difficulty: run + (1 - cut) * 1.3 });
    }
  }
  pots.sort((a, b) => a.difficulty - b.difficulty);
  const routes = [...pots.slice(0, 3), ...straight];
  for (const { ball, angle } of routes) {
    const blocked = physics.aim(angle)?.hit;
    if (blocked == null || blocked === ball.id) continue;
    for (const power of [0.69, 0.62, 0.77, 0.84, 0.92]) {
      for (const pitch of [0.66, 0.76, 0.87]) {
        const candidate = { ...shot(angle, power), pitch };
        const guide = physics.aim(angle, candidate);
        if (guide?.hit === ball.id && !guide.offTable) yield candidate;
      }
    }
  }
}

// Subtract the angular shadows of nearer balls in target-relative coordinates.
// A blocker at least a diameter in front is reached before the target along
// every overlapping ray. Leave ambiguous depth overlaps uncredited.
function openAngles({ cue, balls, radius }, target) {
  const dx = target.x - cue.x, dz = target.z - cue.z;
  const span = Math.hypot(dx, dz);
  const diameter = 2 * radius;
  const halfAngle = Math.asin(Math.min(1, diameter / span));
  let windows = [[-halfAngle, halfAngle]];
  for (const ball of balls) {
    if (ball === cue || ball === target || ball.pocketed) continue;
    const bx = ball.x - cue.x, bz = ball.z - cue.z;
    const depth = Math.hypot(bx, bz);
    if (depth + diameter > span) continue;
    const offset = Math.atan2(bz * dx - bx * dz, bx * dx + bz * dz);
    const width = Math.asin(Math.min(1, diameter / depth));
    const left = offset - width, right = offset + width;
    if (right <= -halfAngle || left >= halfAngle) continue;
    const remaining = [];
    for (const [lo, hi] of windows) {
      if (lo < left) remaining.push([lo, Math.min(hi, left)]);
      if (hi > right) remaining.push([Math.max(lo, right), hi]);
    }
    if (!remaining.length) return [];
    windows = remaining;
  }
  return windows;
}

export function fullyCovered(physics, target) {
  return openAngles(physics, target).length === 0;
}

function positionValue(next, turn) {
  if (!next || next.match.ballInHand) return -8;
  const { physics, match } = next;
  if (match.winner !== null) return match.winner === turn ? 11 : -11;
  const legal = match.targets(physics.balls);
  const targets = physics.balls.filter(ball => legal.includes(ball.id));
  const position = nextPotQuality(physics, targets);
  if (match.turn === turn) return 3.4 + 5 * position;
  const canCombo = match.mode === 'nine' && combinationShots(physics, targets[0], false).length > 0;
  const hidden = !position && !canCombo && targets.length && targets.every(target => fullyCovered(physics, target));
  return 2.5 - (canWinByPottingOnlyTarget(match, targets) ? 9 : 6) * position
    - (canCombo ? 0.8 : 0) + (hidden ? 0.8 : 0);
}

function assessShot(state, candidate, exact, settings, trial, spentBudget) {
  const { turn } = state.match;
  const winning = exact.match.winner === turn;
  let sum = 0;
  let holds = 0;
  let misses = 0;
  let exposed = null;
  let exposure = Infinity;
  for (const [aim, pace] of STROKE_CHECKS) {
    if (spentBudget()) return null;
    const next = trial(state, varyStroke(candidate, settings, aim, pace));
    const value = positionValue(next, turn);
    sum += value;
    if (next && (next.match.winner === turn || (!winning && next.match.winner === null && next.match.turn === turn))) holds++;
    if (next && next.match.winner === null && !next.match.ballInHand && next.match.turn !== turn) {
      misses++;
      if (value < exposure) {
        exposure = value;
        exposed = next;
      }
    }
  }
  const preciseOnly = exact.match.turn === turn && holds === 0;
  const controlCost = 0.35 * candidate.power ** 2 + 0.12 * Math.abs(candidate.spin.x);
  return {
    value: sum / STROKE_CHECKS.length + 0.08 * positionValue(exact, turn) - (preciseOnly ? 2 : 0) - controlCost,
    holds, misses, reply: exact.match.turn !== turn ? exact : exposed,
  };
}

function rankMoves(game, physics, targets, ids, placement, settings, trial, tryShot, spentBudget) {
  const root = { next: game, parent: null };
  const { turn } = game.match;
  const expert = settings === LEVELS.pro;
  const contacts = defensiveShots(physics, targets, ids, placement);
  const options = function* () {
    const attacks = attackOptions(game, physics, targets, settings, 0, expert);
    for (let i = 0; i < Math.max(contacts.length, attacks.length); i++) {
      if (attacks[i]) yield attacks[i];
      if (contacts[i]) yield contacts[i];
    }
    if (!contacts.length) yield* cushionShots(physics, targets, placement).slice(0, 12);
    if (expert && !placement) yield* (contacts.length ? bankOptions(physics, targets) : jumpOptions(physics, targets));
  };

  const safeties = [], pots = [], wins = [];
  for (const shot of options()) {
    if (spentBudget() || (spentBudget(0.45) && (safeties.length || pots.length || wins.length))) break;
    const next = trial(game, shot);
    if (!next || next.match.ballInHand || next.match.winner === 1 - turn) continue;
    const node = { next, shot, plan: shot, parent: root, total: positionValue(next, turn) - 0.08 * shot.power };
    if (next.match.winner === turn) wins.push(node);
    else if (next.match.turn === turn) pots.push(node);
    else safeties.push(node);
  }

  // If only one tolerance check fits, test the possible finish first.
  const groups = [distinctLeaves(wins, 6, true), distinctLeaves(safeties, 6, true), distinctLeaves(pots, 8, true)];
  const rated = [];
  // Give each type of shot time for a tolerance check before testing more variants of any one type.
  for (let index = 0; index < 8 && !spentBudget(0.8); index++) {
    for (const group of groups) {
      const node = group[index];
      if (!node) continue;
      node.assessment = assessShot(game, node.shot, node.next, settings, trial, spentBudget);
      if (!node.assessment) continue;
      if (node.next.match.winner === turn && node.assessment.holds === STROKE_CHECKS.length)
        return { best: node.shot, frontier: [] };
      node.total = node.assessment.value;
      rated.push(node);
    }
  }
  rated.sort((first, second) => second.total - first.total);

  let best = null;
  let bestValue = -Infinity;
  const replyBudgetSpent = () => spentBudget(0.92);
  for (const node of rated) {
    const { value, misses, reply } = node.assessment;
    if (value <= bestValue) break;
    let risk = 0;
    if (reply && misses) {
      if (!replyBudgetSpent()) risk = opponentRisk(reply, tryShot, replyBudgetSpent, true);
      if (best && replyBudgetSpent()) continue;
    }
    node.total = value - risk * misses / STROKE_CHECKS.length;
    if (node.total <= bestValue) continue;
    best = node;
    bestValue = node.total;
  }
  if (!best || best.next.match.turn !== turn || best.next.match.winner !== null || best.assessment.holds < LINE_MIN_HOLDS) {
    // Before any tolerance assessment completes, compare the best simulated
    // outcome in each group. Iteration order would always favor a safety.
    const selected = best?.shot ?? groups.map(group => group[0]).filter(Boolean)
      .sort((a, b) => b.total - a.total)[0]?.shot;
    return selected ? { best: selected, frontier: [] } : null;
  }

  const positions = rated.filter(node => node.next.match.winner === null && node.next.match.turn === turn &&
    node.assessment.holds >= LINE_MIN_HOLDS && node.total >= bestValue - 0.6);
  return { best: best.shot, frontier: distinctLeaves(positions, settings.width, true) };
}

function reliableLine(parent, shot, next, settings, trial, spentBudget) {
  for (let node = parent; node.parent; node = node.parent) {
    node.assessment ??= assessShot(node.parent.next, node.shot, node.next, settings, trial, spentBudget);
    if (!node.assessment || node.assessment.holds < LINE_MIN_HOLDS) return false;
  }
  return assessShot(parent.next, shot, next, settings, trial, spentBudget)?.holds >= LINE_MIN_HOLDS;
}

function chooseShot(game, random, settings, continuation) {
  const { match } = game;
  if (game.inShot || game.physics.moving || match.winner !== null) return null;
  const expert = settings === LEVELS.pro;
  if (expert && continuation.length) {
    const plan = resumeLine(game, continuation);
    if (plan) return plan;
  }
  const physics = fromRack(game.physics);
  const ids = match.targets(physics.balls);
  const targets = physics.balls.filter(ball => ids.includes(ball.id));
  if (!targets.length) return null;
  if (match.isBreak) return openingShot(physics, targets.find(ball => ball.id === 1) ?? targets[0], random);

  const placement = match.ballInHand ? openSpot(physics) : null;
  if (match.ballInHand && !placement) return null;
  const origin = placement ?? physics.cue;
  targets.sort((first, second) => distance(origin, first) - distance(origin, second));
  const straight = angleTo(origin, targets[0]);
  let best = shot(straight, 0.66, placement);
  let bestScore = -Infinity;
  let trials = 0;
  const started = performance.now();
  const spentBudget = (fraction = 1) => trials >= settings.simulations * fraction ||
    performance.now() >= started + settings.budgetMs * fraction;
  const consider = (plan, score) => {
    if (score <= bestScore) return;
    bestScore = score;
    best = plan;
  };
  const trial = (state, candidate) => {
    trials++;
    return simulate(state, candidate);
  };
  const tryShot = (state, candidate) => {
    const next = trial(state, candidate);
    return { next, score: scoreShot(state, next, candidate, expert) };
  };
  const ranked = settings !== LEVELS.casual
    ? rankMoves(game, physics, targets, ids, placement, settings, trial, tryShot, spentBudget) : null;
  if (ranked) best = ranked.best;
  const root = { next: game, total: 0, plan: null, parent: null };
  let frontier = ranked?.frontier ?? [root];
  for (let depth = ranked ? 1 : 0; depth < settings.depth && frontier.length; depth++) {
    const leaves = [];
    for (const parent of frontier) {
      const state = parent.next;
      const layout = depth ? fromRack(state.physics) : physics;
      const legal = depth ? state.match.targets(layout.balls) : ids;
      const objects = depth ? layout.balls.filter(ball => legal.includes(ball.id)) : targets;
      const nextAttacks = function* () {
        yield* attackOptions(state, layout, objects, settings, depth, expert);
        if (expert && !spentBudget() && !state.match.ballInHand && canWinByPottingOnlyTarget(state.match, objects))
          yield* bankOptions(layout, objects);
      };
      for (const candidate of nextAttacks()) {
        if ((ranked || bestScore >= 0) && spentBudget()) return best;
        const { next, score } = tryShot(state, candidate);
        const plan = parent.plan ?? candidate;
        if (score >= 1_000) {
          if (ranked && depth > 0 && !reliableLine(parent, candidate, next, settings, trial, spentBudget)) continue;
          return expert ? winningLine(parent, candidate, next) : plan;
        }
        const total = parent.total + score * 0.78 ** depth;
        if (!ranked && (depth === 0 || score >= 10)) consider(plan, total);
        if (score >= 10) leaves.push({ next, total, plan, parent, shot: candidate });
      }
    }
    frontier = distinctLeaves(leaves, settings.width, expert);
  }
  if (ranked || bestScore >= 10) return best;

  for (const candidate of defensiveShots(physics, targets, ids, placement)) {
    const { score } = tryShot(game, candidate);
    consider(candidate, score);
    if (bestScore >= 3.9) return best;
    if (bestScore >= 0 && spentBudget()) break;
  }

  if (bestScore < 0) {
    for (const candidate of cushionShots(physics, targets.slice(0, 3), placement).slice(0, 12)) {
      const { score } = tryShot(game, candidate);
      consider(candidate, score);
      if (bestScore >= 3.9 || (bestScore >= 0 && spentBudget())) break;
    }
  }

  return best;
}

export function planComputerShot(game, random = Math.random, level = 'pro', continuation = []) {
  const settings = LEVELS[level] ?? LEVELS.pro;
  const plan = chooseShot(game, random, settings, continuation);
  if (!plan) return null;
  // Draw once for the actual stroke. Most attempts are closer to the aim point than the extremes.
  return varyStroke(plan, settings, random() + random() - 1, random() + random() - 1);
}
