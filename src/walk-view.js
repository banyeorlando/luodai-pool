import { FLOOR_HEIGHT, tableOuterSize } from './scene-geometry.js';

const CLEARANCE = 0.43;
const QUARTER_TURN = Math.PI / 2;
const SIDES = [[0, 1], [1, 0], [0, -1], [-1, 0]];
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const wrap = (distance, length) => ((distance % length) + length) % length;

export function railWalk(table) {
  const outer = tableOuterSize(table);
  const halfLength = outer.length / 2;
  const halfWidth = outer.width / 2;
  let length = 0;
  const sides = SIDES.map(([nx, nz]) => {
    const dx = nz;
    const dz = -nx;
    const run = nz ? outer.length : outer.width;
    const x = (nx - dx) * halfLength;
    const z = (nz - dz) * halfWidth;
    const side = { x, z, nx, nz, dx, dz, run, endX: x + dx * run, endZ: z + dz * run, start: length };
    length += run + QUARTER_TURN * CLEARANCE;
    return side;
  });
  return { sides, length, halfLength, halfWidth };
}

function station(side, meters) {
  const { x, z, nx, nz, dx, dz, run, endX, endZ } = side;
  if (meters <= run) return { x: x + dx * meters + nx * CLEARANCE, z: z + dz * meters + nz * CLEARANCE };
  const turn = (meters - run) / CLEARANCE;
  const outward = Math.cos(turn) * CLEARANCE;
  const along = Math.sin(turn) * CLEARANCE;
  return { x: endX + nx * outward + dx * along, z: endZ + nz * outward + dz * along };
}

export function railPosition(path, distance) {
  const meters = wrap(distance, path.length);
  const side = path.sides.findLast(({ start }) => meters >= start);
  return station(side, meters - side.start);
}

export function shortestWalk(path, from, to) {
  return wrap(to - from + path.length / 2, path.length) - path.length / 2;
}

export function approachDistance(path, cue, angle) {
  const { halfLength, halfWidth } = path;
  const vx = -Math.cos(angle);
  const vz = -Math.sin(angle);
  const distanceToX = vx ? (Math.sign(vx) * (halfLength + CLEARANCE) - cue.x) / vx : Infinity;
  const distanceToZ = vz ? (Math.sign(vz) * (halfWidth + CLEARANCE) - cue.z) / vz : Infinity;
  let distance = Math.min(distanceToX, distanceToZ);
  let x = cue.x + vx * distance;
  let z = cue.z + vz * distance;

  if (Math.abs(x) > halfLength && Math.abs(z) > halfWidth) {
    const dx = cue.x - Math.sign(x) * halfLength;
    const dz = cue.z - Math.sign(z) * halfWidth;
    const dot = dx * vx + dz * vz;
    distance = -dot + Math.sqrt(Math.max(0, dot ** 2 - dx ** 2 - dz ** 2 + CLEARANCE ** 2));
    x = cue.x + vx * distance;
    z = cue.z + vz * distance;
  }

  let closest = Infinity;
  let start = 0;
  for (const side of path.sides) {
    const { dx, dz, nx, nz, run, endX, endZ } = side;
    const along = clamp((x - side.x) * dx + (z - side.z) * dz, 0, run);
    const outward = (x - endX) * nx + (z - endZ) * nz;
    const tangent = (x - endX) * dx + (z - endZ) * dz;
    const arc = run + clamp(Math.atan2(tangent, outward), 0, QUARTER_TURN) * CLEARANCE;
    for (const meters of [along, arc]) {
      const point = station(side, meters);
      const squared = (point.x - x) ** 2 + (point.z - z) ** 2;
      if (squared >= closest) continue;
      closest = squared;
      start = side.start + meters;
    }
  }
  return start;
}

export function standingFrame(path, aspect, { distance, focus, tilt = 0, crouch = 0 }) {
  const eye = { ...railPosition(path, distance), y: FLOOR_HEIGHT + 1.65 - 0.58 * crouch };
  const dx = (focus?.x ?? 0) - eye.x;
  const dz = (focus?.z ?? 0) - eye.z;
  const bearing = Math.atan2(dz, dx);
  const level = Math.atan2((focus?.y ?? 0) - eye.y, Math.hypot(dx, dz));
  const pitch = clamp(level + tilt, -1.30, 0.12);
  const flat = Math.cos(pitch);
  return {
    eye,
    target: { x: eye.x + flat * Math.cos(bearing), y: eye.y + Math.sin(pitch), z: eye.z + flat * Math.sin(bearing) },
    fov: 54 + Math.max(0, 1.5 - aspect) * 8,
  };
}
