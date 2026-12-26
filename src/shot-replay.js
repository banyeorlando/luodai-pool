import { cueClearance, FOLLOW_THROUGH_SECONDS, strokeGapAt } from './shot-motion.js';

function snapshot(physics, time) {
  return {
    time,
    balls: physics.balls.map(({ id, x, z, height, vx, vy, vz, pocketed, offTable, orientation }) => ({
      id, x, z, height, vx, vy, vz, pocketed, offTable, orientation: [...(orientation ?? [0, 0, 0, 1])],
    })),
  };
}

export class ShotRecorder {
  #physics;
  #stroke;
  #player;
  #opening;
  #frames;
  #steps = 0;
  #impacts = [];
  #pocketTimes = {};
  #firstContact = null;
  #lastOut = 0;
  #lastPocket = 0;
  #position;
  #metrics = { launchSpeed: 0, distance: 0, apex: 0 };
  #forward;
  #impactListener;

  constructor(physics, stroke, match) {
    this.#physics = physics;
    this.#stroke = { ...stroke };
    this.#player = match.turn;
    this.#opening = match.isBreak;
    this.#frames = [snapshot(physics, 0)];
    this.#position = { x: stroke.x, z: stroke.z };
    this.#forward = physics.onImpact;
    this.#impactListener = (kind, strength, point, time) => {
      const { x, z } = point;
      this.#impacts.push({ kind, strength, x, z, time: stroke.impactAt + time });
      if (kind === 'cue') {
        const { vx, vy, vz } = physics.cue;
        this.#metrics.launchSpeed = Math.hypot(vx, vy, vz);
        this.#frames.push(snapshot(physics, stroke.impactAt));
      }
      this.#forward?.(kind, strength, point, time);
    };
    physics.onImpact = this.#impactListener;
  }

  step = (physics) => {
    const time = this.#stroke.impactAt + physics.shotTime;
    const { firstHit, pocketed, offTable } = physics.events;
    const { x, z, height } = physics.cue;
    this.#metrics.distance += Math.hypot(x - this.#position.x, z - this.#position.z);
    this.#metrics.apex = Math.max(this.#metrics.apex, height);
    this.#position.x = x;
    this.#position.z = z;
    const contact = firstHit !== null && !this.#firstContact;
    const drop = pocketed.length > this.#lastPocket;
    const removed = offTable.length > this.#lastOut;
    if (contact) this.#firstContact = { id: firstHit, time };
    if (drop) for (const id of pocketed.slice(this.#lastPocket)) this.#pocketTimes[id] = time;
    this.#lastPocket = pocketed.length;
    this.#lastOut = offTable.length;
    if (++this.#steps % 4 === 0 || contact || drop || removed) this.#frames.push(snapshot(physics, time));
  };

  finish() {
    const physics = this.#physics;
    if (physics.onImpact === this.#impactListener) physics.onImpact = this.#forward;
    const motionEnd = this.#stroke.impactAt + physics.shotTime;
    if (motionEnd > this.#frames.at(-1).time) this.#frames.push(snapshot(physics, motionEnd));
    const duration = Math.max(motionEnd, this.#stroke.impactAt + FOLLOW_THROUGH_SECONDS);
    const cuePath = [];
    for (const { balls, time } of this.#frames) {
      const [cue] = balls;
      const previous = cuePath.at(-1);
      if (!previous || Math.hypot(cue.x - previous.x, cue.z - previous.z, cue.height - previous.height) >= 0.024
        || time === motionEnd) cuePath.push({ x: cue.x, z: cue.z, height: cue.height });
      if (cue.pocketed) break;
    }
    return {
      frames: this.#frames,
      player: this.#player,
      opening: this.#opening,
      angle: this.#stroke.angle,
      stroke: this.#stroke,
      impactAt: this.#stroke.impactAt,
      firstContact: this.#firstContact,
      impacts: this.#impacts,
      pocketTimes: this.#pocketTimes,
      events: structuredClone(physics.events),
      metrics: this.#metrics,
      cuePath,
      motionEnd,
      duration,
    };
  }
}

function mixBall(first, second, factor) {
  const mix = (a, b) => a + (b - a) * factor;
  const dot = first.orientation.reduce((sum, value, index) => sum + value * second.orientation[index], 0);
  const orientation = first.orientation.map((value, index) =>
    mix(value, second.orientation[index] * (dot < 0 ? -1 : 1)));
  const magnitude = Math.hypot(...orientation);
  return {
    ...first,
    x: mix(first.x, second.x),
    z: mix(first.z, second.z),
    height: mix(first.height, second.height),
    vx: mix(first.vx, second.vx),
    vy: mix(first.vy, second.vy),
    vz: mix(first.vz, second.vz),
    orientation: orientation.map(value => value / magnitude),
  };
}

export function replayFrame(replay, elapsed) {
  const time = Math.max(0, Math.min(replay.duration, elapsed));
  const { frames, stroke, impactAt } = replay;
  let left = 0;
  let right = frames.length - 1;
  while (right - left > 1) {
    const middle = (left + right) >> 1;
    if (frames[middle].time <= time) left = middle;
    else right = middle;
  }
  const start = frames[left];
  const end = frames[right];
  const factor = time >= end.time ? 1 : Math.max(0, (time - start.time) / (end.time - start.time));
  const balls = factor === 1 ? end.balls : time <= impactAt || factor === 0 ? start.balls
      : start.balls.map((ball, index) => mixBall(ball, end.balls[index], factor));
  const gap = strokeGapAt(stroke, time);
  return {
    balls,
    angle: replay.angle,
    stroke: gap === null ? null : { ...stroke, gap: cueClearance(stroke, gap, balls[0]) },
    cameraAnchor: { x: stroke.x, z: stroke.z, angle: stroke.angle },
    moving: time >= impactAt && time < replay.motionEnd,
    breakLine: replay.opening && time <= impactAt,
  };
}

export class ReplayPlayback {
  #cursor = 0;

  constructor(shot, rate = 0.5) {
    this.shot = shot;
    this.rate = rate;
    this.time = 0;
    this.playing = true;
  }

  seek(time) {
    if (!Number.isFinite(time)) return;
    this.time = Math.max(0, Math.min(this.shot.duration, time));
    const impacts = this.shot.impacts;
    const next = impacts.findIndex(event => event.time > this.time);
    this.#cursor = next < 0 ? impacts.length : next;
  }

  tick(dt) {
    if (!this.playing || !Number.isFinite(dt) || dt <= 0) return [];
    this.time = Math.min(this.shot.duration, this.time + dt * this.rate);
    const start = this.#cursor;
    const impacts = this.shot.impacts;
    while (this.#cursor < impacts.length && impacts[this.#cursor].time <= this.time) this.#cursor++;
    if (this.time === this.shot.duration) this.playing = false;
    return impacts.slice(start, this.#cursor);
  }
}
