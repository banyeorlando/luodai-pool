import { normalizeManualMotion } from './manual-stroke.js';
import { normalizeSpin, Physics, strikePitch } from './physics.js';
import { Match, rackBalls } from './rules.js';
import { cueClearance, REST_GAP, strokeGapAt } from './shot-motion.js';
import { ShotRecorder } from './shot-replay.js';
import { traceShotGuide } from './shot-guide.js';
import { breakLineX, DEFAULT_TABLE } from './table.js';

function respot(physics, id) {
  const { radius, length } = physics.table;
  const step = radius * 2 + 0.002;
  const limit = length / 2 - radius;
  const foot = length / 4;
  for (let offset = 0; offset < length; offset += step) {
    if (foot + offset <= limit && physics.placeBall(id, foot + offset, 0)) return;
    if (offset && foot - offset >= -limit && physics.placeBall(id, foot - offset, 0)) return;
  }
}

export function settleShot(physics, match) {
  const { respot: ids } = match.finishShot(physics.events, physics.balls);
  for (const id of ids) respot(physics, id);
  if (match.ballInHand) physics.cue.pocketed = true;
}

export class Game {
  #recorder;

  constructor(mode, table = DEFAULT_TABLE, random, layout = null) {
    this.match = new Match(mode);
    this.table = table;
    this.match.isBreak = !layout;
    this.physics = new Physics(layout ?? rackBalls(mode, table, random), table, { trackRotation: true });
    this.inShot = false;
    this.stroke = null;
    this.cameraAnchor = null;
    this.lastReplay = null;
    this.playerReplays = [null, null];
    this.angle = 0;
    this.aimAtTarget();
  }

  get cue() {
    return this.physics.balls.find(ball => ball.id === 0);
  }

  get canAim() {
    return !this.inShot && !this.match.ballInHand && this.match.winner === null;
  }

  get canShoot() {
    return this.canAim && (!this.match.isBreak || this.cue.x <= breakLineX(this.table));
  }

  canPlaceBreakCue(point) {
    return Boolean(point && this.match.isBreak && this.canAim && point.x <= breakLineX(this.table)
      && this.physics.canPlace(0, point.x, point.z));
  }

  placeBreakCue(point) {
    if (!this.canPlaceBreakCue(point) || !this.physics.placeBall(0, point.x, point.z)) return false;
    this.aimAtTarget();
    return true;
  }

  aimAt(point) {
    if (!point || !this.canAim) return false;
    const dx = point.x - this.cue.x;
    const dz = point.z - this.cue.z;
    if (Math.hypot(dx, dz) < this.table.radius * 0.6) return false;
    this.angle = Math.atan2(dz, dx);
    return true;
  }

  aimAtTarget() {
    if (!this.canAim) return;
    const legal = this.match.targets(this.physics.balls);
    const cue = this.cue;
    const candidates = this.physics.balls.filter(ball => legal.includes(ball.id)).map(ball => {
      const dx = ball.x - cue.x;
      const dz = ball.z - cue.z;
      return { id: ball.id, angle: Math.atan2(dz, dx), distance: Math.hypot(dx, dz) };
    }).sort((first, second) => first.distance - second.distance);
    if (!candidates.length) return;

    const straight = candidates.find(({ id, angle }) => this.physics.aim(angle)?.hit === id);
    if (straight) {
      this.angle = straight.angle;
      return;
    }

    for (const { id, angle, distance } of candidates) {
      const rimAngle = Math.asin(Math.min(1, this.table.radius * 2 / distance));
      for (const fraction of [-0.5, 0.5, -0.82, 0.82, -0.96, 0.96]) {
        const edge = angle + rimAngle * fraction;
        if (this.physics.aim(edge)?.hit === id) {
          this.angle = edge;
          return;
        }
      }
    }

    this.angle = candidates[0].angle;
  }

  previewStroke(power, spin = 0, elevation = 0) {
    const tip = normalizeSpin(spin);
    if (!this.canAim || !tip) return null;
    const pitch = strikePitch(this.table, this.cue, this.angle, tip, elevation);
    const aim = this.physics.aim(this.angle, { power, spin: tip, breakShot: this.match.isBreak, pitch, followRail: true });
    return aim && { ...aim, pitch };
  }

  traceGuide(power, spin = 0, elevation = 0) {
    const tip = normalizeSpin(spin);
    if (!this.canAim || !tip) return null;
    const pitch = strikePitch(this.table, this.cue, this.angle, tip, elevation);
    return traceShotGuide(this.physics, this.angle, { power, spin: tip, pitch, breakShot: this.match.isBreak });
  }

  shoot(power, spin = 0, charge = 0, elevation = 0) {
    const tip = normalizeSpin(spin);
    if (!this.canShoot || !Number.isFinite(power) || power <= 0 || !tip) return false;

    const strength = Math.min(1, power);
    const held = Math.min(strength, Math.max(0, Number.isFinite(charge) ? charge : 0));
    const startGap = REST_GAP + 0.055 * held;
    const pullTime = 0.15 + 0.06 * strength - 0.12 * held;
    this.#setupStroke(strength, tip, elevation, {
      gap: startGap, startGap, elapsed: 0, pullTime, impactAt: pullTime + 0.095 - 0.025 * strength,
    });
    return true;
  }

  strike(power, spin, elevation, gesture) {
    const tip = normalizeSpin(spin);
    const motion = normalizeManualMotion(gesture);
    if (!this.canShoot || this.physics.moving || this.cue.pocketed ||
      !Number.isFinite(power) || power <= 0 || !tip || !motion) return false;
    const impactAt = motion.points.at(-1).time;
    this.#setupStroke(Math.min(1, power), tip, elevation, {
      gap: 0, startGap: motion.points[0].gap, elapsed: impactAt, impactAt, motion,
    });
    return this.#launchStroke();
  }

  #setupStroke(power, spin, elevation, timing) {
    this.cameraAnchor = { x: this.cue.x, z: this.cue.z, angle: this.angle };
    this.stroke = {
      ...this.cameraAnchor, ...timing,
      power, spin, pitch: strikePitch(this.table, this.cue, this.angle, spin, elevation),
    };
    this.#recorder = new ShotRecorder(this.physics, this.stroke, this.match);
    this.inShot = true;
  }

  #launchStroke() {
    const { angle, power, pitch, spin, x, z } = this.stroke;
    if (!this.physics.shoot(angle, power, spin, { breakShot: this.match.isBreak, pitch })) return false;
    const { vx, vy, vz } = this.cue;
    const strength = Math.min(1, Math.sqrt(Math.hypot(vx, vy, vz) / 12));
    this.physics.onImpact?.('cue', strength, { x, z }, 0);
    return true;
  }

  tick(dt) {
    if (!this.inShot || !Number.isFinite(dt) || dt <= 0) return false;
    const time = Math.min(dt, 0.25);
    const physicsTime = this.stroke ? this.#advanceStroke(time) : time;
    this.physics.advance(physicsTime, this.#recorder.step);
    if (this.stroke) this.stroke.gap = cueClearance(this.stroke, this.stroke.gap, this.cue);
    if (this.physics.moving || this.stroke) return false;
    this.inShot = false;
    this.cameraAnchor = null;
    this.lastReplay = this.#recorder.finish();
    this.playerReplays[this.lastReplay.player] = this.lastReplay;
    this.#recorder = null;
    settleShot(this.physics, this.match);
    this.aimAtTarget();
    return true;
  }

  #advanceStroke(dt) {
    const stroke = this.stroke;
    const timeToImpact = Math.max(0, stroke.impactAt - stroke.elapsed);
    stroke.elapsed += dt;
    if (stroke.elapsed >= stroke.impactAt && timeToImpact > 0) this.#launchStroke();
    const gap = strokeGapAt(stroke, stroke.elapsed);
    if (gap === null) this.stroke = null;
    else stroke.gap = gap;
    return Math.max(0, dt - timeToImpact);
  }

  placeCue(point) {
    if (this.inShot || !this.match.ballInHand || this.match.winner !== null || !point) return false;
    if (!this.physics.placeBall(0, point.x, point.z)) return false;
    this.match.ballInHand = false;
    this.aimAtTarget();
    return true;
  }
}
