import { advanceFlight, contactFriction, INERTIA_FACTOR, reboundOnBed, spatialImpulse } from './airborne.js';
import { collidePocket, onPocketShelf, overPocketCut, rayPocketCut } from './pocket-physics.js';
import {
  CUSHION_PROFILE, MAX_CUE_PITCH, POCKET_REACH, RAIL_CAP_INNER_EDGE, RAIL_CAP_TOP,
  cuePose, cueTipPosition, cushionSegments, cushionThroat, pocketLayout, tableOuterSize,
} from './scene-geometry.js';
import { breakLineX, DEFAULT_TABLE, DEFAULT_TABLE_RESPONSE } from './table.js';

const STEP = 1 / 480;
const EPSILON = 1e-9;
const SLIDING_DECELERATION = 1.96;
const SPIN_DRAG = 0.44;
const CUSHION_FRICTION = 0.14;
const CLOTH_FRICTION = 0.20;
const CUSHION_CONTACT_RISE = 0.4;
const CUSHION_CONTACT_RUN = Math.sqrt(1 - CUSHION_CONTACT_RISE ** 2);
const BALL_RESTITUTION = 0.95;
const STOP_SPEED = 0.004;
const MAX_LAUNCH_SPEED = 6.4;
const MAX_BREAK_SPEED = 12.4;
const FREE = 0;
const RIGID = 1;
const DENSE = 2;
const SHAFT_END_MASS_RATIO = 0.045;
const CONTACT_SUBSTEPS = 48;
const CONTACT_STIFFNESS = 39_500_000;
const CONTACT_DAMPING = 145;
const AIR_CUSHION_RESTITUTION = 0.78;

export const MAX_TIP_OFFSET_RATIO = 0.46;
export { DEFAULT_TABLE as TABLE, STEP as PHYSICS_STEP };

export function normalizeSpin(spin) {
  const { x, y } = Number.isFinite(spin) ? { x: 0, y: spin } : spin ?? {};
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const magnitude = Math.max(1, Math.hypot(x, y));
  return { x: x / magnitude, y: y / magnitude };
}

export function strikePitch(table, cue, angle, spin, pitch = 0) {
  return cuePose(table, { x: cue.x, z: cue.z, angle, gap: 0, spin, pitch }, MAX_TIP_OFFSET_RATIO).pitch;
}

function effectivePitch(pitch) {
  return Number.isFinite(pitch) && pitch >= 0.09 ? Math.min(pitch, MAX_CUE_PITCH) : 0;
}

function shotEvents() {
  return {
    firstHit: null,
    pocketed: [],
    offTable: [],
    jumpOvers: [],
    illegalJump: false,
    pocketByBall: {},
    railAfterContact: false,
    railBalls: [],
  };
}

function distanceSquared(a, b) {
  return (a.x - b.x) ** 2 + (a.z - b.z) ** 2;
}

function rayCircle(origin, direction, center, radius) {
  const x = center.x - origin.x;
  const z = center.z - origin.z;
  const projection = x * direction.x + z * direction.z;
  const discriminant = radius ** 2 - (x * direction.z - z * direction.x) ** 2;
  // A tangent only grazes the surface and cannot deliver a normal impulse.
  if (projection < 0 || discriminant <= EPSILON * radius) return Infinity;
  return Math.max(0, projection - Math.sqrt(discriminant));
}

// Both endpoints can be clear on a fast, thin cut. Solve backwards along the
// actual relative displacement, including elevation, to recover first touch.
function crossedContact(ball, other, dx, dy, dz, squared, diameter) {
  const sx = dx - (other.previousX - ball.previousX);
  const sy = dy - (other.previousHeight - ball.previousHeight);
  const sz = dz - (other.previousZ - ball.previousZ);
  const projection = dx * sx + dy * sy + dz * sz;
  const travel2 = sx * sx + sy * sy + sz * sz;
  if (projection <= 0 || projection >= travel2) return null;
  const discriminant = projection * projection - travel2 * (squared - diameter * diameter);
  // Match the aim ray's tangent tolerance in squared distance.
  if (discriminant <= travel2 * EPSILON * diameter) return null;
  const fraction = (projection + Math.sqrt(discriminant)) / travel2;
  if (fraction > 1 + EPSILON) return null;
  return {
    nx: (dx - sx * fraction) / diameter,
    ny: (dy - sy * fraction) / diameter,
    nz: (dz - sz * fraction) / diameter,
    rewind: fraction * STEP,
  };
}

function jawTravel(jaw, x, z) {
  return (x - jaw.x) * jaw.dx + (z - jaw.z) * jaw.dz;
}

function jawCenter(jaw, x, z) {
  const travel = Math.max(0, Math.min(jaw.length, jawTravel(jaw, x, z)));
  return { x: jaw.x + travel * jaw.dx, z: jaw.z + travel * jaw.dz };
}

function rayJaw(origin, direction, jaw, radius) {
  const clearance = radius + jaw.radius;
  let hit = Math.min(rayCircle(origin, direction, jaw, clearance), rayCircle(origin, direction, jaw.end, clearance));
  const x = origin.x - jaw.x;
  const z = origin.z - jaw.z;
  const offset = x * jaw.dz - z * jaw.dx;
  const lateral = direction.x * jaw.dz - direction.z * jaw.dx;
  if (offset * lateral < -EPSILON) {
    const time = (Math.sign(offset) * clearance - offset) / lateral;
    const along = (x + direction.x * time) * jaw.dx + (z + direction.z * time) * jaw.dz;
    if (time >= -EPSILON && along >= 0 && along <= jaw.length) hit = Math.min(hit, Math.max(0, time));
  }
  return hit;
}

function rayCushion(origin, direction, cushion, radius) {
  const { axis, along, edge, start, end, nearJaw, farJaw } = cushion;
  const inward = -Math.sign(edge);
  let distance = Infinity;
  if (inward * direction[axis] < -EPSILON) {
    const travel = (edge + inward * radius - origin[axis]) / direction[axis];
    const bearing = origin[along] + travel * direction[along];
    if (travel >= -EPSILON && bearing >= start && bearing <= end)
      distance = Math.max(0, travel);
  }
  return Math.min(
    distance,
    rayJaw(origin, direction, nearJaw, radius),
    rayJaw(origin, direction, farJaw, radius),
  );
}

function applyClothFriction(ball, radius, dt, rolling) {
  if (ball.wy) {
    const spinLoss = SPIN_DRAG * dt * INERTIA_FACTOR / radius;
    ball.wy = Math.abs(ball.wy) <= spinLoss ? 0 : ball.wy - Math.sign(ball.wy) * spinLoss;
  }
  // The contact point moves at v + ω × (0, -radius, 0).
  const slipX = ball.vx + radius * ball.wz;
  const slipZ = ball.vz - radius * ball.wx;
  const slipSpeed = Math.hypot(slipX, slipZ);
  const slidingTime = Math.min(dt, slipSpeed / ((1 + INERTIA_FACTOR) * SLIDING_DECELERATION));
  if (slipSpeed > EPSILON) {
    const friction = SLIDING_DECELERATION * slidingTime / slipSpeed;
    const dvx = -slipX * friction;
    const dvz = -slipZ * friction;
    ball.vx += dvx;
    ball.vz += dvz;
    ball.wx -= dvz * INERTIA_FACTOR / radius;
    ball.wz += dvx * INERTIA_FACTOR / radius;
  }
  if (slidingTime >= dt) return;

  const speed = Math.hypot(ball.vx, ball.vz);
  const remaining = speed - rolling * (dt - slidingTime);
  if (remaining <= STOP_SPEED) {
    Object.assign(ball, { vx: 0, vz: 0, wx: 0, wz: 0 });
    return;
  }
  const damping = remaining / speed;
  ball.vx *= damping;
  ball.vz *= damping;
  ball.wx = ball.vz / radius;
  ball.wz = -ball.vx / radius;
}

function launchBall(ball, radius, angle, speed, tip, pitch = 0, restitution) {
  ball.vx = Math.cos(angle) * speed;
  ball.vz = Math.sin(angle) * speed;
  const torque = MAX_TIP_OFFSET_RATIO * INERTIA_FACTOR / radius;
  ball.wx = ball.vz * tip.y * torque;
  ball.wy = speed * tip.x * torque;
  ball.wz = -ball.vx * tip.y * torque;
  if (pitch === 0) return;

  const horizontal = Math.cos(pitch);
  const downward = Math.sin(pitch);
  ball.wx += ball.vx * tip.x * torque * downward;
  ball.wz += ball.vz * tip.x * torque * downward;
  ball.wy *= horizontal;
  ball.vx *= horizontal;
  ball.vz *= horizontal;
  ball.vy = -speed * downward;
  reboundOnBed(ball, radius, restitution);
}

export function launchAngle(angle, tip) {
  const offset = MAX_TIP_OFFSET_RATIO * Math.hypot(tip.x, tip.y);
  const lateral = MAX_TIP_OFFSET_RATIO * tip.x;
  return angle - Math.atan(SHAFT_END_MASS_RATIO * lateral / Math.sqrt(1 - offset ** 2));
}

function speedForPower(power, breakShot) {
  return (breakShot ? MAX_BREAK_SPEED : MAX_LAUNCH_SPEED) * Math.min(1, power) ** 1.25;
}

export function powerFromCueSpeed(speed, spin = 0, breakShot = false) {
  const tip = normalizeSpin(spin);
  if (!tip || !Number.isFinite(speed) || speed <= 0) return 0;
  const massRatio = 0.17 / 0.54;
  const efficiency = 0.89;
  const offset = MAX_TIP_OFFSET_RATIO * Math.hypot(tip.x, tip.y);
  const rotation = 1 + INERTIA_FACTOR * offset ** 2;
  // Alciatore TP A.30, Eq. 19. Off-center contact transfers some energy to rotation.
  const transfer = (1 + Math.sqrt(efficiency - (1 - efficiency) * rotation / massRatio)) / (rotation + massRatio);
  return Math.min(1, (speed * transfer / (breakShot ? MAX_BREAK_SPEED : MAX_LAUNCH_SPEED)) ** 0.8);
}

function cueAtDistance(radius, angle, power, tip, breakShot, distance, rolling) {
  const speed = speedForPower(power, breakShot);
  const slip = speed * (1 - tip.y * MAX_TIP_OFFSET_RATIO * INERTIA_FACTOR);
  const slideTime = Math.abs(slip) / ((1 + INERTIA_FACTOR) * SLIDING_DECELERATION);
  const deceleration = Math.sign(slip) * SLIDING_DECELERATION;
  const rollingSpeed = speed - deceleration * slideTime;
  const slideDistance = (speed + rollingSpeed) * slideTime / 2;
  const sliding = distance <= slideDistance;
  const run = sliding ? distance : distance - slideDistance;
  const startSpeed = sliding ? speed : rollingSpeed;
  const acceleration = sliding ? deceleration : rolling;
  const endSpeedSquared = startSpeed ** 2 - 2 * acceleration * run;
  if (endSpeedSquared <= STOP_SPEED ** 2) return null;
  const elapsed = 2 * run / (Math.sqrt(endSpeedSquared) + startSpeed) + (sliding ? 0 : slideTime);
  const cue = {};
  launchBall(cue, radius, angle, speed, tip);
  applyClothFriction(cue, radius, elapsed, rolling);
  return cue;
}

function integrateRotation(ball, dt) {
  const speed = Math.hypot(ball.wx, ball.wy, ball.wz);
  if (speed < EPSILON) return;
  const halfAngle = speed * dt / 2;
  const factor = Math.sin(halfAngle) / speed;
  const dx = ball.wx * factor;
  const dy = ball.wy * factor;
  const dz = ball.wz * factor;
  const dw = Math.cos(halfAngle);
  const [x, y, z, w] = ball.orientation;
  ball.orientation[0] = dx * w + dw * x + dy * z - dz * y;
  ball.orientation[1] = dy * w + dw * y + dz * x - dx * z;
  ball.orientation[2] = dz * w + dw * z + dx * y - dy * x;
  ball.orientation[3] = dw * w - dx * x - dy * y - dz * z;
}

function reboundFromCushion(ball, radius, nx, nz, normalSpeed, restitution) {
  const tx = nz;
  const tz = -nx;
  const rise = CUSHION_CONTACT_RISE;
  const run = CUSHION_CONTACT_RUN;
  let tangentSpeed = ball.vx * tx + ball.vz * tz;
  let spinNormal = radius * (ball.wx * nx + ball.wz * nz);
  let spinTangent = radius * (ball.wx * tx + ball.wz * tz);
  let sideSpin = radius * ball.wy;
  const impulse = -normalSpeed / (24 * run);
  let work = 0;
  let compressionWork = 0;
  const workLoss = 1 - restitution ** 2;

  // The raised nose and cloth both apply friction during impact (Mathavan et al., 2010).
  do {
    const slipAlong = tangentSpeed - run * sideSpin - rise * spinNormal;
    const slipUp = rise * normalSpeed + spinTangent;
    const cushionFriction = -Math.min(CUSHION_FRICTION * impulse /
      Math.max(EPSILON, Math.hypot(slipAlong, slipUp)), 1 / (1 + INERTIA_FACTOR));
    const along = cushionFriction * slipAlong;
    const up = cushionFriction * slipUp;

    const slipNormal = normalSpeed - spinTangent;
    const slipTangent = tangentSpeed + spinNormal;
    const clothLoad = Math.max(0, rise * impulse - run * up);
    const clothFriction = -Math.min(CLOTH_FRICTION * clothLoad /
      Math.max(EPSILON, Math.hypot(slipNormal, slipTangent)), 1 / (1 + INERTIA_FACTOR));
    const clothNormal = clothFriction * slipNormal;
    const clothTangent = clothFriction * slipTangent;

    const deltaNormal = run * impulse + rise * up + clothNormal;
    const stepWork = impulse * (normalSpeed + deltaNormal / 2);
    compressionWork = Math.min(compressionWork, work + stepWork);
    const finalWork = workLoss * compressionWork;
    const fraction = stepWork > 0 ? Math.min(1, (finalWork - work) / stepWork) : 1;
    normalSpeed += fraction * deltaNormal;
    tangentSpeed += fraction * (along + clothTangent);
    spinNormal += fraction * INERTIA_FACTOR * (clothTangent - rise * along);
    spinTangent += fraction * INERTIA_FACTOR * (up - clothNormal);
    sideSpin -= fraction * INERTIA_FACTOR * run * along;
    work += fraction * stepWork;
    if (fraction < 1) break;
  } while (normalSpeed <= 0 || work < workLoss * compressionWork);

  ball.vx = nx * normalSpeed + tx * tangentSpeed;
  ball.vz = nz * normalSpeed + tz * tangentSpeed;
  ball.wx = (nx * spinNormal + tx * spinTangent) / radius;
  ball.wz = (nz * spinNormal + tz * spinTangent) / radius;
  ball.wy = sideSpin / radius;
}

function throwImpulse(radius, ball, other, nx, nz, dvx, dvz, normalImpulse) {
  const tangential = dvx * nz - dvz * nx - radius * (ball.wy + other.wy);
  if (Math.abs(tangential) <= EPSILON) return 0;
  const vertical = radius * ((ball.wx + other.wx) * nz - (ball.wz + other.wz) * nx);
  const slip = Math.hypot(tangential, vertical);
  // The planar impulse uses only the horizontal component of the ball-to-ball slip.
  const friction = contactFriction(slip);
  const slide = Math.min(slip / (2 * (1 + INERTIA_FACTOR)), friction * normalImpulse);
  return -slide * tangential / slip;
}

function collisionImpulse(radius, ball, other, nx, ny, nz, closingSpeed, normalImpulse) {
  if (ny || other.vy !== ball.vy) {
    return spatialImpulse(radius, ball, other, nx, ny, nz, closingSpeed, normalImpulse);
  }
  const slide = throwImpulse(radius, ball, other, nx, nz, other.vx - ball.vx, other.vz - ball.vz, normalImpulse);
  return {
    vx: nx * normalImpulse + nz * slide,
    vy: 0,
    vz: nz * normalImpulse - nx * slide,
    wx: 0,
    wy: -slide * INERTIA_FACTOR / radius,
    wz: 0,
  };
}

const IMPULSE_AXES = ['vx', 'vy', 'vz', 'wx', 'wy', 'wz'];

export class Physics {
  #compressing = false;
  #cueTouchedRail = false;
  #lowStrike = false;

  constructor(balls, table = DEFAULT_TABLE, { trackRotation = false } = {}) {
    this.table = table;
    this.response = table.response ?? DEFAULT_TABLE_RESPONSE;
    this.halfLength = table.length / 2;
    this.halfWidth = table.width / 2;
    this.headString = breakLineX(table);
    this.radius = table.radius;
    const outer = tableOuterSize(table);
    this.outerHalfLength = outer.length / 2;
    this.outerHalfWidth = outer.width / 2;
    this.pockets = pocketLayout(table);
    this.cushions = cushionSegments(table).map(segment => {
      const { axis: along, side, edge, min, max } = segment;
      return {
        axis: along === 'x' ? 'z' : 'x', along, edge: side * edge, start: min, end: max,
        nearJaw: cushionThroat(table, segment, 'min').contact, farJaw: cushionThroat(table, segment, 'max').contact,
        outer: (along === 'x' ? this.outerHalfWidth : this.outerHalfLength) - edge - 0.005,
      };
    });
    this.balls = balls.map(({ id, x, z, pocketed = false }) => ({
      id,
      x,
      z,
      previousX: x,
      previousZ: z,
      height: 0,
      previousHeight: 0,
      dropPocket: null,
      vx: 0,
      vy: 0,
      vz: 0,
      wx: 0,
      wy: 0,
      wz: 0,
      pocketed,
      offTable: false,
      ...(trackRotation ? { orientation: [0, 0, 0, 1] } : {}),
    }));
    this.cue = this.balls.find((ball) => ball.id === 0);
    this.events = shotEvents();
    this.moving = false;
    this.remainder = 0;
    this.shotTime = 0;
    this.onImpact = null;
  }

  shoot(angle, power, spin = 0, { breakShot = false, pitch = 0 } = {}) {
    const tip = normalizeSpin(spin);
    if (
      this.moving ||
      !this.cue ||
      this.cue.pocketed ||
      !Number.isFinite(angle) ||
      !Number.isFinite(power) ||
      !tip ||
      power <= 0
    )
      return false;

    const elevation = effectivePitch(pitch);
    launchBall(this.cue, this.radius, launchAngle(angle, tip), speedForPower(power, breakShot), tip,
      elevation, this.response.bed);
    this.#lowStrike = elevation > 0 && cueTipPosition({
      x: this.cue.x, z: this.cue.z, angle, gap: 0, spin: tip, pitch: elevation,
    }, this.radius, MAX_TIP_OFFSET_RATIO).y < this.radius;
    this.events = shotEvents();
    this.remainder = 0;
    if (breakShot) {
      this.events.breakLineBalls = [];
      for (const ball of this.balls) ball.behindHeadString = ball.x < this.headString;
    }
    this.shotTime = 0;
    this.#compressing = false;
    this.#cueTouchedRail = false;
    this.moving = true;
    return true;
  }

  canPlace(id, x, z) {
    const { halfLength, halfWidth, radius } = this;
    if (
      !Number.isFinite(x) ||
      !Number.isFinite(z) ||
      Math.abs(x) > halfLength - radius ||
      Math.abs(z) > halfWidth - radius
    )
      return false;

    const point = { x, z };
    return (
      !this.pockets.some(pocket => overPocketCut(x, z, pocket)) &&
      !this.balls.some(
        (ball) =>
          ball.id !== id &&
          !ball.pocketed &&
          distanceSquared(point, ball) < (2 * radius) ** 2,
      )
    );
  }

  placeBall(id, x, z) {
    const ball = this.balls.find((candidate) => candidate.id === id);
    if (!ball || this.moving || !this.canPlace(id, x, z)) return false;
    Object.assign(ball, {
      x, z, previousX: x, previousZ: z, height: 0, previousHeight: 0, dropPocket: null,
      vx: 0, vy: 0, vz: 0, wx: 0, wy: 0, wz: 0, pocketed: false, offTable: false,
    });
    if (ball.orientation) ball.orientation = [0, 0, 0, 1];
    return true;
  }

  #firstAimContact(origin, direction, excludedId) {
    const { halfLength, halfWidth, radius } = this;
    const edgeX = direction.x >= 0 ? halfLength : -halfLength;
    const edgeZ = direction.z >= 0 ? halfWidth : -halfWidth;
    let distance = Infinity;
    for (const cushion of this.cushions)
      distance = Math.min(distance, rayCushion(origin, direction, cushion, radius));

    let pocket = null;
    for (const [index, opening] of this.pockets.entries()) {
      const contact = rayPocketCut(origin, direction, opening);
      if (contact < distance) {
        distance = contact;
        pocket = index;
      }
    }

    if (!Number.isFinite(distance)) {
      distance = Math.max(0, Math.min(
        direction.x ? (edgeX - origin.x) / direction.x : Infinity,
        direction.z ? (edgeZ - origin.z) / direction.z : Infinity,
      ));
    }

    let object = null;
    for (const ball of this.balls) {
      if (ball === origin || ball.id === excludedId || ball.pocketed) continue;
      const hitDistance = rayCircle(origin, direction, ball, 2 * radius);
      if (hitDistance < distance || (!object && pocket === null && hitDistance <= distance + EPSILON)) {
        distance = hitDistance;
        object = ball;
        pocket = null;
      }
    }

    return { x: origin.x + direction.x * distance, z: origin.z + direction.z * distance, object, pocket };
  }

  hasPocketPath(ball, { target, index }) {
    const dx = target.x - ball.x;
    const dz = target.z - ball.z;
    const distance = Math.hypot(dx, dz);
    if (distance <= EPSILON) return false;
    return this.#firstAimContact(ball, { x: dx / distance, z: dz / distance }, 0).pocket === index;
  }

  aim(angle, stroke) {
    const cue = this.cue;
    if (!cue || cue.pocketed || this.moving || !Number.isFinite(angle))
      return null;

    if (stroke && !stroke.followRail && effectivePitch(stroke.pitch)) return this.#traceStroke(angle, stroke, false);
    const tip = stroke ? normalizeSpin(stroke.spin ?? 0) : null;
    const heading = tip ? launchAngle(angle, tip) : angle;
    const direction = { x: Math.cos(heading), z: Math.sin(heading) };
    const { x, z, object } = this.#firstAimContact(cue, direction, 0);
    const railCut = stroke?.followRail && !stroke.breakShot && this.balls.some(ball =>
      ball.id && !ball.pocketed && this.#atRail(ball) &&
      Math.hypot(ball.x - x, ball.z - z) <= 2 * this.radius + 0.004);
    if (railCut || (stroke && effectivePitch(stroke.pitch))) return this.#traceStroke(angle, stroke, railCut);
    if (!object) return { x, z, hit: null };
    const dx = object.x - x;
    const dz = object.z - z;
    const separation = Math.hypot(dx, dz);
    if (separation === 0) return { x, z, hit: object.id };
    let objectDirection = { x: dx / separation, z: dz / separation };
    let objectSpeed;
    if (stroke) {
      const contact = tip && stroke.power > 0 && cueAtDistance(
        this.radius, heading, stroke.power, tip, stroke.breakShot, Math.hypot(x - cue.x, z - cue.z), this.response.rolling,
      );
      if (!contact) return { x, z, hit: object.id, reachable: false };
      const { vx, vz } = contact;
      const { x: nx, z: nz } = objectDirection;
      const impulse = (vx * nx + vz * nz) * (1 + BALL_RESTITUTION) / 2;
      const slide = throwImpulse(this.radius, contact, object, nx, nz, -vx, -vz, impulse);
      objectSpeed = Math.hypot(impulse, slide);
      if (objectSpeed > EPSILON)
        objectDirection = { x: (nx * impulse + nz * slide) / objectSpeed, z: (nz * impulse - nx * slide) / objectSpeed };
    }
    const end = this.#firstAimContact(object, objectDirection, 0);
    return {
      x,
      z,
      hit: object.id,
      reachable: true,
      objectDirection,
      objectSpeed,
      objectEnd: { x: end.x, z: end.z },
      objectPocket: end.pocket,
      objectHit: end.object?.id ?? null,
    };
  }

  #atRail(ball) {
    return this.halfLength - Math.abs(ball.x) <= this.radius + 0.001 ||
      this.halfWidth - Math.abs(ball.z) <= this.radius + 0.001;
  }

  #traceStroke(angle, stroke, railCut) {
    const probe = new Physics(this.balls.filter(ball => !ball.pocketed), this.table);
    if (!probe.shoot(angle, stroke.power, stroke.spin, stroke)) return null;
    const { cue } = probe;
    const position = () => ({ x: cue.x, z: cue.z, height: cue.height });
    const path = [position()];
    let railContact;
    for (let i = 1; i <= 2_400 && probe.moving; i++) {
      probe.advance(STEP);
      if (i % 16 === 0) path.push(position());
      if (probe.events.firstHit !== null || cue.pocketed) break;
      if (probe.#cueTouchedRail) {
        railContact ??= position();
        if (!railCut || distanceSquared(railContact, cue) > (2 * this.radius) ** 2) break;
      }
    }
    const end = position();
    path.push(end);
    const hit = probe.events.firstHit;
    const result = { ...end, path, hit, offTable: cue.offTable, illegalJump: probe.events.illegalJump };
    if (hit === null) return result;

    const movingBall = probe.balls.find(ball => ball.id === hit);
    const object = this.balls.find(ball => ball.id === hit);
    const speed = Math.hypot(movingBall.vx, movingBall.vz);
    if (speed <= EPSILON || movingBall.height > 0.006 || Math.abs(movingBall.vy) > 0.15) return result;
    const objectDirection = { x: movingBall.vx / speed, z: movingBall.vz / speed };
    const contact = this.#firstAimContact(object, objectDirection, 0);
    const corner = railCut && this.#atRail(object) && !contact.object && this.#nearPocket(contact.x, contact.z);
    if (corner?.x) {
      // Once the ball reaches a facing, its pace decides whether it drops or rattles out.
      let atPocket = false;
      for (let tick = 0; tick < 2400 && probe.moving && !movingBall.pocketed; tick++) {
        const near = this.#nearPocket(movingBall.x, movingBall.z) === corner;
        if ((atPocket && !near) || (!movingBall.vx && !movingBall.vz && !movingBall.vy && !movingBall.height)) break;
        atPocket ||= near;
        probe.step();
      }
      contact.pocket = probe.events.pocketByBall[hit] === corner.index ? corner.index : null;
    }
    return {
      ...result,
      objectDirection,
      objectEnd: { x: contact.x, z: contact.z },
      objectPocket: contact.pocket,
      objectHit: contact.object?.id ?? null,
    };
  }

  advance(dt, afterStep) {
    if (!this.moving || !Number.isFinite(dt) || dt <= 0) return;
    this.remainder += Math.min(dt, 0.25);
    while (this.moving && this.remainder + EPSILON >= STEP) {
      this.remainder -= STEP;
      this.step();
      afterStep?.(this);
    }
  }

  step() {
    this.shotTime += STEP;
    const { halfLength, halfWidth, radius } = this;
    const mode = this.#compressing ? DENSE : this.#contactMode();
    if (mode === DENSE) this.#advanceDenseContacts();
    else this.#advanceRigidContacts(mode === RIGID);
    this.#checkJump();

    const crossed = this.events.breakLineBalls;
    for (const ball of this.balls) {
      if (ball.pocketed) continue;
      if (crossed && ball.id) {
        const behind = ball.x < this.headString;
        if (behind && !ball.behindHeadString && Math.abs(ball.z) <= halfWidth && !crossed.includes(ball.id))
          crossed.push(ball.id);
        ball.behindHeadString = behind;
      }
      const outside = Math.abs(ball.x) > halfLength || Math.abs(ball.z) > halfWidth;
      const beyondCabinet = Math.abs(ball.x) > this.outerHalfLength + radius ||
        Math.abs(ball.z) > this.outerHalfWidth + radius;
      const pocket = this.pockets[ball.dropPocket];
      if (pocket && ball.height <= -2 * radius) {
        const speed = Math.hypot(ball.vx, ball.vy, ball.vz);
        this.#removeBall(ball);
        this.events.pocketed.push(ball.id);
        this.events.pocketByBall[ball.id] = pocket.index;
        this.onImpact?.('pocket', Math.min(1, 0.45 + speed / 8), pocket.hole, this.shotTime);
      } else if (beyondCabinet || (!pocket && ball.height < -radius) ||
        (outside && !ball.vx && !ball.vz && !ball.vy && !this.#onShelf(ball.x, ball.z))) {
        this.#removeBall(ball);
        ball.offTable = true;
        this.events.offTable.push(ball.id);
      }
    }
    this.moving = this.balls.some((ball) => !ball.pocketed &&
      (ball.vx || ball.vy || ball.vz || ball.wx || ball.wy || ball.wz || ball.height));
  }

  #checkJump() {
    const cue = this.cue;
    if (!cue || cue.pocketed || cue.height <= this.radius) return;
    for (const ball of this.balls) {
      if (ball === cue || ball.pocketed || cue.height <= ball.height || this.events.jumpOvers.includes(ball.id)) continue;
      const projected = distanceSquared(cue, ball);
      if (projected >= this.radius ** 2 || projected + (cue.height - ball.height) ** 2 < (2 * this.radius) ** 2) continue;
      this.events.jumpOvers.push(ball.id);
      if (this.#lowStrike) this.events.illegalJump = true;
    }
  }

  #removeBall(ball) {
    Object.assign(ball, { vx: 0, vy: 0, vz: 0, wx: 0, wy: 0, wz: 0, dropPocket: null, pocketed: true });
  }

  #nearPocket(x, z) {
    const edge = Math.abs(x);
    if (Math.abs(z) < this.halfWidth - POCKET_REACH ||
      (edge > POCKET_REACH && edge < this.halfLength - POCKET_REACH)) return null;
    return this.pockets.find(pocket =>
      Math.abs(x - pocket.x) < POCKET_REACH && Math.abs(z - pocket.z) < POCKET_REACH) ?? null;
  }

  #onShelf(x, z) {
    const pocket = this.#nearPocket(x, z);
    return pocket && onPocketShelf(x, z, pocket);
  }

  #moveThroughPocket(ball, dt, pocket) {
    if (ball.dropPocket === null && !ball.height && !ball.vy && !overPocketCut(ball.x, ball.z, pocket)) {
      const speed = Math.hypot(ball.vx, ball.vz);
      const direction = { x: ball.vx / speed, z: ball.vz / speed };
      const beforeLip = Math.min(dt, rayPocketCut(ball, direction, pocket) / speed);
      ball.x += ball.vx * beforeLip;
      ball.z += ball.vz * beforeLip;
      applyClothFriction(ball, this.radius, beforeLip, this.response.rolling);
      dt -= beforeLip;
    }
    advanceFlight(ball, this.radius, dt, -Infinity, this.response.bed);
    if (ball.dropPocket === null && ball.height <= 0 && overPocketCut(ball.x, ball.z, pocket))
      ball.dropPocket = pocket.index;
    if (ball.dropPocket !== null) collidePocket(ball, pocket, this.radius);
  }

  #flightSurface(ball, dt) {
    const point = { x: ball.x + ball.vx * dt, z: ball.z + ball.vz * dt };
    if ((Math.abs(point.x) <= this.halfLength && Math.abs(point.z) <= this.halfWidth) ||
      this.#onShelf(point.x, point.z)) return 0;

    let support = -Infinity;
    const nose = CUSHION_PROFILE[1][1];
    const [crownDepth, crown] = CUSHION_PROFILE[2];
    for (const { axis, along, edge, start, end, outer } of this.cushions) {
      const outward = Math.sign(edge) * (point[axis] - edge);
      if (outward < 0 || outward > outer || point[along] < start || point[along] > end) continue;
      const top = outward >= RAIL_CAP_INNER_EDGE ? RAIL_CAP_TOP
        : nose + (crown - nose) * Math.min(1, outward / crownDepth);
      if (ball.height >= top - 0.003) support = Math.max(support, top);
    }
    return support;
  }

  #moveBalls(dt) {
    for (const ball of this.balls) {
      if (ball.pocketed) continue;
      ball.previousX = ball.x;
      ball.previousZ = ball.z;
      ball.previousHeight = ball.height;
      if (!ball.height && !ball.vy && !ball.vx && !ball.vz && !ball.wx && !ball.wy && !ball.wz) continue;
      if (ball.orientation) integrateRotation(ball, dt);
      const nextX = ball.x + ball.vx * dt;
      const nextZ = ball.z + ball.vz * dt;
      const pocket = this.#nearPocket(nextX, nextZ);
      const outside = Math.abs(ball.x) > this.halfLength || Math.abs(ball.z) > this.halfWidth;
      const leavingBehindJaw = outside && pocket?.index === ball.dropPocket;
      if (ball.dropPocket !== null && (ball.height < 0 || leavingBehindJaw)) {
        this.#moveThroughPocket(ball, dt, this.pockets[ball.dropPocket]);
        continue;
      }
      if (pocket && overPocketCut(nextX, nextZ, pocket)) {
        this.#moveThroughPocket(ball, dt, pocket);
        continue;
      }
      ball.dropPocket = null;
      if (ball.height || ball.vy || (outside && !this.#onShelf(ball.x, ball.z))) {
        const surface = this.#flightSurface(ball, dt);
        const { clothTime, landing } = advanceFlight(ball, this.radius, dt, surface, this.response.bed);
        if (clothTime) applyClothFriction(ball, this.radius, clothTime, this.response.rolling);
        if (landing > 0.06 && surface > 0) this.#reportRailImpact(ball, -landing);
        else if (landing > 0.32) this.onImpact?.('land', Math.min(0.8, landing / 3), ball, this.shotTime);
      } else {
        ball.x += ball.vx * dt;
        ball.z += ball.vz * dt;
        applyClothFriction(ball, this.radius, dt, this.response.rolling);
      }
    }
  }

  #advanceRigidContacts(checkPairs) {
    const { balls } = this;
    const diameter = 2 * this.radius;
    this.#moveBalls(STEP);
    for (let pass = 0; pass < 3; pass++) {
      let changed = false;
      // Only the first pass covers a time interval. Later passes repair overlaps
      // caused by a previous impulse or a cushion repositioning a ball.
      const reach = pass === 0 ? diameter + 2 * MAX_BREAK_SPEED * STEP : diameter;
      if (checkPairs) {
        for (let i = 0; i < balls.length; i++) {
          const ball = balls[i];
          if (ball.pocketed) continue;
          for (let j = i + 1; j < balls.length; j++) {
            const other = balls[j];
            if (other.pocketed || Math.abs(other.x - ball.x) > reach || Math.abs(other.z - ball.z) > reach) continue;
            if (this.collideBalls(ball, other, pass === 0)) changed = true;
          }
        }
      }
      for (const ball of balls) {
        if (!ball.pocketed && this.#collideCushions(ball, pass === 0 ? STEP : 0)) changed = true;
      }
      if (!changed) break;
      checkPairs = true;
    }
  }

  #pairOrigins = [];
  #pairs = [];

  // Reuse a conservative neighbour list. Each centre may move at most
  // margin per axis before the next rebuild, so a pair excluded at
  // reach + 2 * margin cannot enter the original swept test unnoticed.
  // Store indices, including pocketed positions, for placement and replay.
  #nearPairs(reach) {
    const { balls } = this;
    const origin = this.#pairOrigins;
    const margin = 0.035;
    if (origin.length === 2 * balls.length) {
      let i = 0;
      for (; i < balls.length; i++) {
        if (Math.abs(balls[i].x - origin[2*i]) >= margin ||
            Math.abs(balls[i].z - origin[2*i+1]) >= margin) break;
      }
      if (i === balls.length) return this.#pairs;
    }

    const pairs = this.#pairs;
    const padded = reach + 2 * margin + EPSILON;
    pairs.length = 0;
    origin.length = 2 * balls.length;
    for (let i = 0; i < balls.length; i++) {
      const { x, z } = balls[i];
      origin[2*i] = x;
      origin[2*i+1] = z;
      for (let j = i + 1; j < balls.length; j++) {
        if (Math.abs(x - balls[j].x) <= padded && Math.abs(z - balls[j].z) <= padded) pairs.push(i, j);
      }
    }
    return pairs;
  }

  #contactMode() {
    const { balls, radius } = this;
    const diameter = 2 * radius;
    const reach = diameter + 2 * MAX_BREAK_SPEED * STEP;
    let mode = FREE;
    const neighbourLimit = (diameter + 0.002) ** 2;
    const pairs = this.#nearPairs(reach);
    for (let i = 0; i < pairs.length; i += 2) {
      const ball = balls[pairs[i]];
      const other = balls[pairs[i+1]];
      if (ball.pocketed || other.pocketed) continue;
      const dx = other.x - ball.x;
      const dz = other.z - ball.z;
      if (Math.abs(dx) > reach || Math.abs(dz) > reach) continue;
      const dy = other.height - ball.height;
      const dvx = other.vx - ball.vx;
      const dvz = other.vz - ball.vz;
      const dvy = other.vy - ball.vy;
      // Reuse this scan to skip all pair work when no relative motion is
      // possible nearby. Still repair resting overlaps and check flight.
      if (dvx || dvz || dvy || dy || ball.vy || dx * dx + dz * dz < diameter * diameter) mode = RIGID;
      if (dx * dvx + dz * dvz + dy * dvy >= 0) continue;
      const endX = dx + dvx * STEP;
      const endZ = dz + dvz * STEP;
      const endY = dy + dvy * STEP;
      if (endX * endX + endZ * endZ + endY * endY >= diameter * diameter) continue;
      if (balls.some(neighbour => neighbour !== ball && neighbour !== other && !neighbour.pocketed &&
        (distanceSquared(neighbour, ball) + (neighbour.height - ball.height) ** 2 < neighbourLimit ||
          distanceSquared(neighbour, other) + (neighbour.height - other.height) ** 2 < neighbourLimit)))
        return DENSE;
    }
    return mode;
  }

  #advanceDenseContacts() {
    const { balls, radius } = this;
    const diameter = 2 * radius;
    const dt = STEP / CONTACT_SUBSTEPS;
    const axes = IMPULSE_AXES.length;
    const changes = new Float64Array(balls.length * axes);
    // Resolve the rack's brief compression in substeps. All contacts read the same velocities.
    for (let slice = 0; slice < CONTACT_SUBSTEPS; slice++) {
      this.#moveBalls(dt);
      changes.fill(0);
      this.#compressing = false;
      for (let i = 0; i < balls.length; i++) {
        const ball = balls[i];
        if (ball.pocketed) continue;
        for (let j = i + 1; j < balls.length; j++) {
          const other = balls[j];
          if (other.pocketed) continue;
          const dx = other.x - ball.x;
          const dz = other.z - ball.z;
          const dy = other.height - ball.height;
          const squared = dx * dx + dz * dz + dy * dy;
          if (squared >= diameter * diameter) continue;

          const distance = Math.sqrt(squared);
          const nx = distance > EPSILON ? dx / distance : 1;
          const nz = distance > EPSILON ? dz / distance : 0;
          const ny = distance > EPSILON ? dy / distance : 0;
          const dvx = other.vx - ball.vx;
          const dvz = other.vz - ball.vz;
          const dvy = other.vy - ball.vy;
          const closingSpeed = dvx * nx + dvz * nz + dvy * ny;
          if (diameter - distance <= EPSILON && closingSpeed >= -EPSILON) continue;
          const impulse = Math.max(0, CONTACT_STIFFNESS * (diameter - distance) - CONTACT_DAMPING * closingSpeed) * dt;
          const delta = collisionImpulse(radius, ball, other, nx, ny, nz, closingSpeed, impulse);
          for (let slot = 0; slot < axes; slot++) {
            const change = delta[IMPULSE_AXES[slot]];
            // Both spheres gain the same rotation at their opposite contact surfaces.
            changes[i * axes + slot] += slot < 3 ? -change : change;
            changes[j * axes + slot] += change;
          }
          this.#compressing = true;

          if (closingSpeed < -EPSILON) {
            const newContact = (dx - dvx * dt) ** 2 + (dz - dvz * dt) ** 2 + (dy - dvy * dt) ** 2 >= diameter * diameter;
            this.#reportBallImpact(ball, other, closingSpeed, newContact);
          }
        }
      }
      for (let i = 0; i < balls.length; i++) {
        const ball = balls[i];
        if (ball.pocketed) continue;
        for (let slot = 0; slot < axes; slot++) ball[IMPULSE_AXES[slot]] += changes[i * axes + slot];
        this.#collideCushions(ball, dt);
      }
    }
  }

  collideBalls(ball, other, sweep = false) {
    const diameter = 2 * this.radius;
    const dx = other.x - ball.x;
    const dz = other.z - ball.z;
    const dy = other.height - ball.height;
    const squared = dx * dx + dz * dz + dy * dy;
    let crossing = null;
    if (squared >= diameter * diameter) {
      if (!sweep) return;
      crossing = crossedContact(ball, other, dx, dy, dz, squared, diameter);
      if (!crossing) return;
    }

    const dvx = other.vx - ball.vx;
    const dvz = other.vz - ball.vz;
    const dvy = other.vy - ball.vy;
    const speedSquared = dvx * dvx + dvz * dvz + dvy * dvy;
    const projection = dx * dvx + dz * dvz + dy * dvy;
    let rewind = crossing?.rewind ?? Infinity;
    if (!crossing && speedSquared > EPSILON) {
      const discriminant =
        projection * projection +
        speedSquared * (diameter * diameter - squared);
      rewind = (projection + Math.sqrt(discriminant)) / speedSquared;
    }

    // Use the contact angle at first touch, before this step moved the centers into overlap.
    const swept = rewind <= STEP * 1.001;
    const distance = Math.sqrt(squared);
    let nx = distance > EPSILON ? dx / distance : 1;
    let nz = distance > EPSILON ? dz / distance : 0;
    let ny = distance > EPSILON ? dy / distance : 0;
    if (crossing) {
      ({ nx, ny, nz } = crossing);
    } else if (swept) {
      nx = (dx - dvx * rewind) / diameter;
      nz = (dz - dvz * rewind) / diameter;
      ny = (dy - dvy * rewind) / diameter;
    }
    const closingSpeed = dvx * nx + dvz * nz + dvy * ny;
    const impulse = -Math.min(0, closingSpeed) * (1 + BALL_RESTITUTION) / 2;
    const correction = swept ? impulse * rewind : (diameter - distance) / 2;
    ball.x -= nx * correction;
    ball.z -= nz * correction;
    other.x += nx * correction;
    other.z += nz * correction;
    if (ny) {
      ball.height = Math.max(ball.dropPocket === null ? 0 : -Infinity, ball.height - ny * correction);
      other.height = Math.max(other.dropPocket === null ? 0 : -Infinity, other.height + ny * correction);
    }

    if (closingSpeed >= -EPSILON) return true;
    const delta = collisionImpulse(this.radius, ball, other, nx, ny, nz, closingSpeed, impulse);
    ball.vx -= delta.vx;
    ball.vy -= delta.vy;
    ball.vz -= delta.vz;
    other.vx += delta.vx;
    other.vy += delta.vy;
    other.vz += delta.vz;
    ball.wx += delta.wx;
    ball.wy += delta.wy;
    ball.wz += delta.wz;
    other.wx += delta.wx;
    other.wy += delta.wy;
    other.wz += delta.wz;

    this.#reportBallImpact(ball, other, closingSpeed);
    return true;
  }

  #reportBallImpact(ball, other, closingSpeed, newContact = true) {
    if (this.events.firstHit === null && (ball.id === 0 || other.id === 0)) {
      this.events.firstHit = ball.id === 0 ? other.id : ball.id;
    }
    if (newContact) this.onContact?.(ball, other);
    if (newContact && closingSpeed < -0.06)
      this.onImpact?.('ball', Math.min(1, -closingSpeed / 4),
        { x: (ball.x + other.x) / 2, z: (ball.z + other.z) / 2 }, this.shotTime);
  }

  #collideCushions(ball, dt) {
    const innerX = this.halfLength - this.radius;
    const innerZ = this.halfWidth - this.radius;
    if (Math.abs(ball.x) < innerX && Math.abs(ball.z) < innerZ &&
        (!dt || (Math.abs(ball.previousX) < innerX && Math.abs(ball.previousZ) < innerZ))) return;
    const { x, z } = ball;
    for (const cushion of this.cushions) this.collideCushion(ball, cushion, dt);
    return x !== ball.x || z !== ball.z;
  }

  collideCushion(ball, cushion, dt) {
    const airborne = Boolean(ball.height || ball.vy);
    const dropping = ball.dropPocket !== null;
    if (ball.height < 0 && !dropping) return;
    const { axis, along, edge, start, end, nearJaw, farJaw } = cushion;
    const noseY = CUSHION_PROFILE[1][1];
    const centerY = ball.height + this.radius;
    const jawAtBall = ball[along] < start ? nearJaw : ball[along] > end ? farJaw : null;
    let surfaceY = noseY;
    if (dropping && centerY < noseY && jawAtBall) {
      const depth = (ball[axis] - edge) * Math.sign(edge);
      if (depth > 0 && jawTravel(jawAtBall, ball.x, ball.z) <= jawAtBall.length) {
        const t = Math.min(1, depth / 0.008);
        const faceY = Math.max(centerY, CUSHION_PROFILE[0][1]);
        surfaceY += (faceY - noseY) * t * t * (3 - 2 * t);
      }
    }
    const lift = dropping ? centerY - surfaceY : airborne ? Math.max(0, centerY - noseY) : 0;
    if (Math.abs(lift) >= this.radius) return;
    const radius = lift ? Math.sqrt(this.radius ** 2 - lift ** 2) : this.radius;
    const inward = -Math.sign(edge);
    let contactAxis = ball[axis];
    let contactAlong = ball[along];
    const beforeAxis = dt ? (axis === 'x' ? ball.previousX : ball.previousZ) : contactAxis;
    const beforeAlong = dt ? (axis === 'x' ? ball.previousZ : ball.previousX) : contactAlong;
    if (Math.min((contactAxis - edge) * inward, (beforeAxis - edge) * inward) > radius ||
        Math.min(beforeAlong, contactAlong) > end + radius + farJaw.reach ||
        Math.max(beforeAlong, contactAlong) < start - radius - nearJaw.reach) return;
    const fromBack = (beforeAxis - edge) * inward < 0;
    if (airborne && fromBack && !dropping) return;

    let swept = false;
    let remaining = 0;
    if (dt) {
      const beforeJaw = beforeAlong < start ? nearJaw : beforeAlong > end ? farJaw : null;
      const beforeCenter = beforeJaw && jawCenter(beforeJaw, ball.previousX, ball.previousZ);
      const beforeDistance = beforeCenter
        ? Math.hypot(ball.previousX - beforeCenter.x, ball.previousZ - beforeCenter.z) - beforeJaw.radius
        : (beforeAxis - edge) * inward;
      const dx = ball.x - ball.previousX;
      const dz = ball.z - ball.previousZ;
      const travel = Math.hypot(dx, dz);
      if (travel > EPSILON && beforeDistance >= radius - EPSILON) {
        // A fast ball can cross a jaw entirely in one step.
        const direction = { x: dx / travel, z: dz / travel };
        const hit = rayCushion({ x: ball.previousX, z: ball.previousZ }, direction, cushion, radius);
        if (hit <= travel + EPSILON) {
          const fraction = Math.min(1, hit / travel);
          contactAxis = beforeAxis + (contactAxis - beforeAxis) * fraction;
          contactAlong = beforeAlong + (contactAlong - beforeAlong) * fraction;
          remaining = (1 - fraction) * dt;
          swept = true;
        }
      }
    }

    const jaw = contactAlong < start ? nearJaw : contactAlong > end ? farJaw : null;
    if (fromBack && dropping && !jaw) return;
    let distance = (contactAxis - edge) * inward;
    let normal = inward;
    let alongNormal = 0;
    if (jaw) {
      const center = axis === 'x' ? jawCenter(jaw, contactAxis, contactAlong) : jawCenter(jaw, contactAlong, contactAxis);
      const perpendicular = contactAxis - center[axis];
      const tangent = contactAlong - center[along];
      const fromCenter = Math.hypot(perpendicular, tangent);
      distance = fromCenter - jaw.radius;
      if (fromCenter > EPSILON) {
        normal = perpendicular / fromCenter;
        alongNormal = tangent / fromCenter;
      }
    }
    if (!swept && distance >= radius) return;

    const nx = axis === 'x' ? normal : alongNormal;
    const nz = axis === 'x' ? alongNormal : normal;
    const ny = lift / this.radius;
    const projection = radius / this.radius;
    const closingSpeed = (ball.vx * nx + ball.vz * nz) * projection + ball.vy * ny;
    if (!swept || closingSpeed < -EPSILON) {
      const overlap = radius - distance;
      ball[axis] = contactAxis + normal * overlap;
      ball[along] = contactAlong + alongNormal * overlap;
    }
    if (closingSpeed >= -EPSILON) return;
    // Blend the softer pocket facing into the straight cushion around the rounded shoulder.
    const facing = jaw?.corner ? Math.min(1, Math.abs(alongNormal) * Math.SQRT2) : 0;
    const restitution = this.response.cushion * (1 - 0.28 * facing);
    if (airborne) {
      const impulse = -closingSpeed * (1 + AIR_CUSHION_RESTITUTION * restitution / DEFAULT_TABLE_RESPONSE.cushion);
      ball.vx += nx * projection * impulse;
      ball.vy += ny * impulse;
      ball.vz += nz * projection * impulse;
    } else {
      reboundFromCushion(ball, radius, nx, nz, closingSpeed, restitution);
    }

    this.#reportRailImpact(ball, closingSpeed);
    ball.x += ball.vx * remaining;
    ball.z += ball.vz * remaining;
  }

  #reportRailImpact(ball, closingSpeed) {
    this.onContact?.(ball, null);
    if (ball.id === 0) this.#cueTouchedRail = true;
    if (this.events.firstHit !== null) {
      this.events.railAfterContact = true;
      if (ball.id !== 0 && !this.events.railBalls.includes(ball.id))
        this.events.railBalls.push(ball.id);
    }
    if (closingSpeed < -0.06)
      this.onImpact?.('rail', Math.min(1, -closingSpeed / 4), { x: ball.x, z: ball.z }, this.shotTime);
  }
}
