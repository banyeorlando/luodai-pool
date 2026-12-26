const clamp = (value, bound) => Math.min(bound, Math.max(-bound, value));
export const QUIET_ROLL = Object.freeze({ gain: 0, pan: 0, cutoff: 650 });

export function soundPosition(point, eye, right) {
  if (!point || !eye || !right) return { pan: 0, distance: 0 };
  const dx = point.x - eye.x;
  const dz = point.z - eye.z;
  const distance = Math.hypot(dx, eye.y - (point.height ?? 0), dz);
  const pan = 1.32 * (dx * right.x + dz * right.z) / (0.3 + distance);
  return { pan: clamp(pan, 0.88), distance };
}

export function soundFalloff(distance) {
  return 1 / (1 + 0.42 * distance + 0.14 * distance ** 2);
}

export function rollingMix(balls, eye, right) {
  let energy = 0;
  let direction = 0;
  let speedSum = 0;
  for (const ball of balls) {
    if (ball.pocketed || Math.abs(ball.height ?? 0) > 0.002 || Math.abs(ball.vy ?? 0) > 0.16) continue;
    const speed = Math.hypot(ball.vx, ball.vz);
    if (!Number.isFinite(speed) || speed <= 0.075) continue;
    const { pan, distance } = soundPosition(ball, eye, right);
    const amplitude = (Math.min(speed, 5.5) / 2.4) ** 0.75 * soundFalloff(distance);
    const weight = amplitude ** 2;
    energy += weight;
    direction += pan * weight;
    speedSum += speed * weight;
  }
  if (energy === 0) return QUIET_ROLL;
  return {
    gain: Math.min(0.115, 0.079 * Math.sqrt(energy)),
    pan: direction / energy,
    cutoff: Math.min(2050, 550 + speedSum / energy * 235),
  };
}
