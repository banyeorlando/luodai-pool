import { POCKET_BACK_HALF_ANGLE, POCKET_BACK_SLOPE, POCKET_BACK_TOP, POCKET_FRONT_HALF_ANGLE, pocketBackRadius } from './scene-geometry.js';

const LIP_RESTITUTION = 0.12;
const LEATHER_RESTITUTION = 0.26;
const BACK_NORMAL_SCALE = 1 / Math.hypot(1, POCKET_BACK_SLOPE);
const BACK_ARC_COSINE = Math.cos(POCKET_BACK_HALF_ANGLE);
const FRONT_ARC_OUTWARD_LIMIT = -Math.cos(POCKET_FRONT_HALF_ANGLE);

export function overPocketCut(x, z, { cut, nx, nz }) {
  const dx = x - cut.x;
  const dz = z - cut.z;
  const across = dx * nz - dz * nx;
  const outward = dx * nx + dz * nz;
  return (across / cut.halfWidth) ** 2 + (outward / cut.halfDepth) ** 2 < 1;
}

export function rayPocketCut(origin, direction, { cut, nx, nz }) {
  const dx = origin.x - cut.x;
  const dz = origin.z - cut.z;
  const across = (dx * nz - dz * nx) / cut.halfWidth;
  const outward = (dx * nx + dz * nz) / cut.halfDepth;
  const va = (direction.x * nz - direction.z * nx) / cut.halfWidth;
  const vo = (direction.x * nx + direction.z * nz) / cut.halfDepth;
  const slope = across * va + outward * vo;
  const distance = across ** 2 + outward ** 2 - 1;
  if (distance <= 0) return 0;
  if (slope >= 0) return Infinity;
  const speed = va ** 2 + vo ** 2;
  const discriminant = slope ** 2 - speed * distance;
  return discriminant < 0 ? Infinity : distance / (-slope + Math.sqrt(discriminant));
}

export function onPocketShelf(x, z, pocket) {
  const dx = x - pocket.cut.x;
  const dz = z - pocket.cut.z;
  return dx * pocket.nx + dz * pocket.nz < 0 && Math.abs(dx * pocket.nz - dz * pocket.nx) < pocket.mouth / 2;
}

function separate(ball, nx, ny, nz, overlap, restitution) {
  ball.x += nx * overlap;
  ball.height += ny * overlap;
  ball.z += nz * overlap;
  const speed = ball.vx * nx + ball.vy * ny + ball.vz * nz;
  if (speed >= 0) return;
  const impulse = -speed * (1 + restitution);
  ball.vx += nx * impulse;
  ball.vy += ny * impulse;
  ball.vz += nz * impulse;
}

export function collidePocket(ball, pocket, radius) {
  const { hole, cut, nx, nz } = pocket;
  const dx = ball.x - hole.x;
  const dz = ball.z - hole.z;
  const distance = Math.hypot(dx, dz);
  if (!distance) return;
  const x = dx / distance;
  const z = dz / distance;
  const y = radius + ball.height;

  // The back of the leather opening leans outward under the collar.
  if (y > -radius && y < POCKET_BACK_TOP && x * nx + z * nz >= BACK_ARC_COSINE) {
    const clearance = (pocketBackRadius(pocket, y) - distance) * BACK_NORMAL_SCALE;
    if (clearance < radius) {
      separate(ball, -x * BACK_NORMAL_SCALE, -POCKET_BACK_SLOPE * BACK_NORMAL_SCALE,
        -z * BACK_NORMAL_SCALE, radius - clearance, LEATHER_RESTITUTION);
      return;
    }
  }

  if (ball.height >= 0 || y <= 0) return;
  const cutX = ball.x - cut.x;
  const cutZ = ball.z - cut.z;
  const across = cutX * nz - cutZ * nx;
  const outward = cutX * nx + cutZ * nz;
  const stretch = Math.hypot(across / cut.halfWidth, outward / cut.halfDepth);
  if (outward > cut.halfDepth * stretch * FRONT_ARC_OUTWARD_LIMIT) return;
  const ga = across / cut.halfWidth ** 2;
  const go = outward / cut.halfDepth ** 2;
  const gradient = Math.hypot(ga, go);
  if (!gradient) return;
  // The cut's local normal also gives the signed clearance near the slate edge.
  const inward = (1 - stretch) * stretch / gradient;
  const clearance = Math.hypot(inward, y);
  if (clearance < radius) {
    const normal = -inward / (clearance * gradient);
    separate(ball, (ga * nz + go * nx) * normal, y / clearance,
      (-ga * nx + go * nz) * normal, radius - clearance, LIP_RESTITUTION);
  }
}
