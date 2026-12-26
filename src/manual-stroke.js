import { gapOnCurve, REST_GAP } from './shot-motion.js';

const METRES_PER_PIXEL = 0.0034;
const MANUAL_TRIGGER_PIXELS = 10;
const MIN_IMPACT_SPEED = 0.16;
const ARM_GAP = 0.048;
const TIP_CLEARANCE = 0.0025;
const SPEED_WINDOW = 0.055;
const MAX_TRACE_SECONDS = 3.2;
const MAX_TRACE_POINTS = 360;
export const MAX_MANUAL_GAP = 0.205;

export function normalizeManualMotion(motion) {
  const { speed, points } = motion ?? {};
  if (!Number.isFinite(speed) || speed < MIN_IMPACT_SPEED || speed > 12 ||
    !Array.isArray(points) || points.length < 2 || points.length > MAX_TRACE_POINTS + 1 ||
    points[0]?.time !== 0 || points.at(-1)?.gap !== 0 || points.at(-1)?.time > MAX_TRACE_SECONDS + 1e-6) return null;
  if (!points.every((point, index) => point && Number.isFinite(point.time) && Number.isFinite(point.gap) &&
    point.gap >= 0 && point.gap <= MAX_MANUAL_GAP && (index === 0 || point.time > points[index - 1].time))) return null;
  return { speed, points: points.map(({ time, gap }) => ({ time, gap })) };
}

export class ManualStroke {
  active = false;
  armed = false;
  gap = REST_GAP;
  speed = 0;

  #originY;
  #originTime;
  #last;
  #trace = [{ time: 0, gap: REST_GAP }];
  #forward = [];
  #complete = false;

  constructor(y, milliseconds) {
    this.#originY = y;
    this.#originTime = milliseconds;
    this.#last = { time: 0, gap: REST_GAP, y };
  }

  move(y, milliseconds) {
    const time = (milliseconds - this.#originTime) / 1000;
    if (this.#complete || !Number.isFinite(y) || !Number.isFinite(time) || time <= this.#last.time) return null;
    if (!this.active) {
      if (y - this.#originY < MANUAL_TRIGGER_PIXELS) return null;
      this.active = true;
      this.gap = Math.min(MAX_MANUAL_GAP, REST_GAP + (y - this.#originY) * METRES_PER_PIXEL);
      this.armed = this.gap >= ARM_GAP;
      this.#record({ y, time, gap: this.gap });
      return null;
    }

    const last = this.#last;
    const proposed = Math.min(MAX_MANUAL_GAP, last.gap + (y - last.y) * METRES_PER_PIXEL);
    if (proposed > last.gap || (proposed === last.gap && !this.#forward.length)) {
      this.speed = 0;
      this.#forward.length = 0;
    } else {
      const crossed = proposed <= 0;
      const contact = crossed ? last.time + (time - last.time) * last.gap / (last.gap - proposed) : time;
      const point = { time: contact, gap: Math.max(0, proposed) };
      if (!this.#forward.length) this.#forward.push(last);
      this.#forward.push(point);
      const from = Math.max(this.#forward[0].time, contact - SPEED_WINDOW);
      while (this.#forward.length > 2 && this.#forward[1].time <= from) this.#forward.shift();
      this.speed = Math.min(12, (gapOnCurve(this.#forward, from) - point.gap) / Math.max(0.004, contact - from));
      if (crossed && this.armed && this.speed >= MIN_IMPACT_SPEED) {
        this.#complete = true;
        this.gap = 0;
        this.#trace.push(point);
        const cutoff = Math.max(this.#trace[0].time, contact - MAX_TRACE_SECONDS);
        const points = [{ time: 0, gap: gapOnCurve(this.#trace, cutoff) },
          ...this.#trace.filter(sample => sample.time > cutoff)
            .map(sample => ({ time: sample.time - cutoff, gap: sample.gap }))];
        return { speed: this.speed, points };
      }
      if (crossed) this.#forward.length = 0;
    }
    this.gap = Math.max(TIP_CLEARANCE, proposed);
    this.armed ||= this.gap >= ARM_GAP;
    this.#record({ y, time, gap: this.gap });
    return null;
  }

  #record(point) {
    this.#last = point;
    this.#trace.push({ time: point.time, gap: point.gap });
    if (this.#trace.length > MAX_TRACE_POINTS) this.#trace.shift();
  }
}
