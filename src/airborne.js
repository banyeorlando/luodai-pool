export const GRAVITY = 9.81;
export const INERTIA_FACTOR = 2.5;

const BED_IMPACT_FRICTION = 0.17;
const MIN_REBOUND_SPEED = 0.22;

export function reboundOnBed(ball, radius, restitution) {
  const speed = Math.max(0, -ball.vy);
  const slipX = ball.vx + radius * ball.wz;
  const slipZ = ball.vz - radius * ball.wx;
  const slip = Math.hypot(slipX, slipZ);
  if (slip > 1e-9) {
    const ratio = Math.min(BED_IMPACT_FRICTION * (1 + restitution) * speed / slip,
      1 / (1 + INERTIA_FACTOR));
    const dx = -slipX * ratio;
    const dz = -slipZ * ratio;
    ball.vx += dx;
    ball.vz += dz;
    ball.wx -= dz * INERTIA_FACTOR / radius;
    ball.wz += dx * INERTIA_FACTOR / radius;
  }
  const rebound = speed * restitution;
  ball.vy = rebound >= MIN_REBOUND_SPEED ? rebound : 0;
  return speed;
}

function fly(ball, dt) {
  ball.x += ball.vx * dt;
  ball.z += ball.vz * dt;
  ball.height += (ball.vy - GRAVITY * dt / 2) * dt;
  ball.vy -= GRAVITY * dt;
}

export function advanceFlight(ball, radius, dt, surface, restitution) {
  if (ball.height === surface && !ball.vy) {
    ball.x += ball.vx * dt;
    ball.z += ball.vz * dt;
    return { clothTime: dt, landing: 0 };
  }
  if ((ball.vy - GRAVITY * dt / 2) * dt + ball.height > surface) {
    fly(ball, dt);
    return { clothTime: 0, landing: 0 };
  }

  const above = Math.max(0, ball.height - surface);
  const time = Math.min(dt, (ball.vy + Math.sqrt(ball.vy ** 2 + 2 * GRAVITY * above)) / GRAVITY);
  fly(ball, time);
  ball.height = surface;
  const landing = reboundOnBed(ball, radius, restitution);
  const remaining = dt - time;
  if (ball.vy > 0) {
    fly(ball, remaining);
    return { clothTime: 0, landing };
  }
  ball.x += ball.vx * remaining;
  ball.z += ball.vz * remaining;
  return { clothTime: remaining, landing };
}

export function contactFriction(slip) {
  return Math.min(0.06, 0.0075 + 0.085 * Math.exp(-1.4 * slip));
}

// Relative contact velocity includes the surface speed from each sphere's rotation.
export function spatialImpulse(radius, ball, other, nx, ny, nz, normal, impulse) {
  const rx = radius * (ball.wx + other.wx);
  const ry = radius * (ball.wy + other.wy);
  const rz = radius * (ball.wz + other.wz);
  const sx = other.vx - ball.vx - (ry * nz - rz * ny) - normal * nx;
  const sy = other.vy - ball.vy - (rz * nx - rx * nz) - normal * ny;
  const sz = other.vz - ball.vz - (rx * ny - ry * nx) - normal * nz;
  const slip = Math.hypot(sx, sy, sz);
  const scale = slip > 1e-9 ? Math.min(contactFriction(slip) * impulse / slip, 1 / (2 * (1 + INERTIA_FACTOR))) : 0;
  const tx = -sx * scale;
  const ty = -sy * scale;
  const tz = -sz * scale;
  const spin = INERTIA_FACTOR / radius;
  return {
    vx: impulse * nx + tx,
    vy: impulse * ny + ty,
    vz: impulse * nz + tz,
    wx: (nz * ty - ny * tz) * spin,
    wy: (nx * tz - nz * tx) * spin,
    wz: (ny * tx - nx * ty) * spin,
  };
}
