// Fitted to the visible Duya I cheeks using the throat width and rail-cap edge as landmarks.
const CORNER_JAW_RADIUS = 0.080;
const SIDE_JAW_RADIUS = 0.066;
const cornerNoseGap = (table) => (table.cornerMouth + 2 * CORNER_JAW_RADIUS) * Math.SQRT1_2 - CORNER_JAW_RADIUS;

export function cushionSegments(table) {
  const cornerGap = cornerNoseGap(table);
  const sideGap = table.sideMouth / 2 + SIDE_JAW_RADIUS;
  const halfLength = table.length / 2;
  const halfWidth = table.width / 2;
  return [-1, 1].flatMap((side) => [
    { axis: 'x', side, edge: halfWidth, min: -halfLength + cornerGap, max: -sideGap },
    { axis: 'x', side, edge: halfWidth, min: sideGap, max: halfLength - cornerGap },
    { axis: 'z', side, edge: halfLength, min: -halfWidth + cornerGap, max: halfWidth - cornerGap },
  ]);
}

export const POCKET_BACK_TOP = 0.041;
export const POCKET_BACK_SLOPE = 0.23;
export const POCKET_BACK_HALF_ANGLE = 2 * Math.PI / 3;
export const POCKET_FRONT_HALF_ANGLE = 0.55 * Math.PI;
export const POCKET_REACH = 0.15;

export function pocketLayout(table) {
  return table.pockets.map(({ x, z }, index) => {
    const corner = x !== 0;
    const mouth = corner ? table.cornerMouth : table.sideMouth;
    const nx = corner ? Math.sign(x) * Math.SQRT1_2 : 0;
    const nz = Math.sign(z) * (corner ? Math.SQRT1_2 : 1);
    const shelf = corner ? 0.024 : 0.006;
    const radius = 0.047 + (mouth - 0.085) * 0.27;
    const lip = shelf - (corner ? mouth / 2 : 0);
    const hole = { x: x + nx * (lip + radius), z: z + nz * (lip + radius), radius };
    const shelfExtension = corner ? 0.004 : 0.007;
    const cut = { x: hole.x + nx * shelfExtension, z: hole.z + nz * shelfExtension,
      halfDepth: radius - shelfExtension, halfWidth: radius + 0.009 };
    return {
      x, z, index, nx, nz, mouth, hole, cut,
      target: { x: x + nx * (lip + 0.017 + shelfExtension), z: z + nz * (lip + 0.017 + shelfExtension) },
      backRadius: radius + 0.019,
    };
  });
}

export function pocketBackRadius(pocket, height) {
  return pocket.backRadius - height * POCKET_BACK_SLOPE;
}

export function pocketCapRadius(pocket, height) {
  return pocketBackRadius(pocket, height) + 0.003;
}

export function cushionJaw(segment, end) {
  const along = segment[end];
  const outerEnd = end === 'min' ? along < 0 : along > 0;
  const radius = segment.axis === 'z' || outerEnd ? CORNER_JAW_RADIUS : SIDE_JAW_RADIUS;
  const edge = segment.side * (segment.edge + radius);
  return segment.axis === 'x' ? { x: along, z: edge, radius } : { x: edge, z: along, radius };
}

export function tableOuterSize(table) {
  return {
    length: table.outerLength ?? table.length + 0.3,
    width: table.outerWidth ?? table.width + 0.3,
  };
}

export const FLOOR_HEIGHT = -0.76;
export const CUE_LENGTH = 1.463;
export const MIN_CUE_PITCH = 0.042;
export const MAX_CUE_PITCH = 0.92;

export function cueTipPosition(shaft, radius, tipRatio) {
  const { x, z, angle, gap, spin, pitch = 0 } = shaft;
  const horizontal = radius * tipRatio * (typeof spin === 'number' ? 0 : spin.x);
  const vertical = radius * tipRatio * (typeof spin === 'number' ? spin : spin.y);
  const back = Math.sqrt(radius * radius - horizontal * horizontal - vertical * vertical) + gap;
  const dx = Math.cos(angle);
  const dz = Math.sin(angle);
  const behind = back * Math.cos(pitch) - vertical * Math.sin(pitch);
  return {
    x: x - dx * behind - dz * horizontal,
    y: radius + back * Math.sin(pitch) + vertical * Math.cos(pitch),
    z: z - dz * behind + dx * horizontal,
  };
}

export const CUSHION_PROFILE = [
  [0.005, 0.005, 0],
  [0, 0.033, 0],
  [0.025, 0.052, 0.006],
  [0.054, 0.051, 0.009],
  [0.055, 0.005, 0.009],
];
export const RAIL_CAP_INNER_EDGE = 0.052;
export const RAIL_CAP_TOP = 0.054;
export const RAIL_CAP_MARGIN = 0.005;
export const TABLE_CORNER_RADIUS = 0.069;
const CORNER_CAP_LENGTH = 0.140;
const CORNER_RAIL_CHAMFER = 0.024;
const SIDE_CAP_OUTSET = 0.002;

export function railEdgePoint(segment, along, out) {
  const across = segment.side * (segment.edge + out);
  return segment.axis === 'x' ? [along, across] : [across, along];
}

export function railCapJoint(table, segment, end) {
  const sign = end === 'max' ? 1 : -1;
  const outer = tableOuterSize(table);
  const across = (segment.axis === 'x' ? outer.width : outer.length) / 2 - RAIL_CAP_MARGIN - segment.edge;
  if (segment.axis === 'z' || segment[end] * sign > 0) {
    const along = (segment.axis === 'x' ? outer.length : outer.width) / 2 - RAIL_CAP_MARGIN - CORNER_CAP_LENGTH;
    return [[sign * (along - CORNER_RAIL_CHAMFER), RAIL_CAP_INNER_EDGE],
      [sign * along, RAIL_CAP_INNER_EDGE + CORNER_RAIL_CHAMFER], [sign * along, across]];
  }
  const halfMouth = table.sideMouth / 2;
  const neck = -sign * (halfMouth + SIDE_CAP_OUTSET);
  return [[-sign * (halfMouth + 0.015), RAIL_CAP_INNER_EDGE], [neck, 0.079], [neck, across]];
}

export function railCapOutline(table, segment) {
  return [...railCapJoint(table, segment, 'min'), ...railCapJoint(table, segment, 'max').reverse()]
    .map(([along, out]) => railEdgePoint(segment, along, out));
}

// The existing emblems occupy the middle sight on each short rail.
export function railSights({ length, width }) {
  return [-1, 1].flatMap(side => [
    ...[-3, -2, -1, 1, 2, 3].map(i => ({ x: i * length / 8, z: side * (width / 2 + 0.096) })),
    ...[-1, 1].map(i => ({ x: side * (length / 2 + 0.096), z: i * width / 4 })),
  ]);
}

export function cushionThroat(table, segment, end) {
  const sign = end === 'max' ? 1 : -1;
  const corner = segment.axis === 'z' || segment[end] * sign > 0;
  const turn = corner ? Math.PI / 4 : Math.PI / 2;
  const alongTangent = corner ? Math.SQRT1_2 : 0;
  const depthTangent = corner ? Math.SQRT1_2 : 1;
  const jaw = cushionJaw(segment, end);
  const tipAlong = jaw.radius * depthTangent;
  const tipDepth = jaw.radius * (1 - alongTangent);
  const [inside, joint] = railCapJoint(table, segment, end);
  const jointAlong = sign * (joint[0] - segment[end]) - tipAlong;
  const jointDepth = joint[1] + 0.001 - tipDepth;
  const length = jointAlong * alongTangent + jointDepth * depthTangent;
  const jointInset = jointDepth * alongTangent - jointAlong * depthTangent;
  const taperStart = length - Math.min(0.014, length / 2);
  const [dx, dz] = segment.axis === 'x' ? [sign * alongTangent, segment.side * depthTangent]
    : [segment.side * depthTangent, sign * alongTangent];
  const contact = {
    ...jaw, corner, dx, dz, length: taperStart, reach: jaw.radius + taperStart * alongTangent,
    end: { x: jaw.x + dx * taperStart, z: jaw.z + dz * taperStart },
  };
  return { sign, corner, turn, alongTangent, depthTangent, tipAlong, tipDepth, inside, length, jointInset, taperStart, contact };
}

export function cornerHousingOutline(table, pocket, height = RAIL_CAP_TOP) {
  const x = Math.abs(pocket.x);
  const z = Math.abs(pocket.z);
  const outer = tableOuterSize(table);
  const outerX = outer.length / 2 - RAIL_CAP_MARGIN;
  const outerZ = outer.width / 2 - RAIL_CAP_MARGIN;
  const longJoint = outerX - CORNER_CAP_LENGTH;
  const shortJoint = outerZ - CORNER_CAP_LENGTH;
  const longInner = [longJoint, z + RAIL_CAP_INNER_EDGE + CORNER_RAIL_CHAMFER];
  const shortInner = [x + RAIL_CAP_INNER_EDGE + CORNER_RAIL_CHAMFER, shortJoint];
  const outline = [[longJoint, outerZ]];
  for (let step = 0; step <= 18; step++) {
    const angle = (1 - step / 18) * Math.PI / 2;
    outline.push([outerX - TABLE_CORNER_RADIUS * (1 - Math.cos(angle)), outerZ - TABLE_CORNER_RADIUS * (1 - Math.sin(angle))]);
  }
  outline.push([outerX, shortJoint]);

  const hx = Math.abs(pocket.hole.x);
  const hz = Math.abs(pocket.hole.z);
  const start = Math.atan2(shortInner[1] - hz, shortInner[0] - hx);
  const end = Math.atan2(longInner[1] - hz, longInner[0] - hx);
  const radius = pocketCapRadius(pocket, height);
  const shortReach = Math.hypot(shortInner[0] - hx, shortInner[1] - hz);
  const longReach = Math.hypot(longInner[0] - hx, longInner[1] - hz);
  const easeToRail = distance => {
    const t = Math.max(0, 1 - distance / 0.42);
    return t * t * (3 - 2 * t);
  };
  for (let step = 0; step <= 54; step++) {
    const angle = start + (end - start) * step / 54;
    const reach = radius + (shortReach - radius) * easeToRail(angle - start) + (longReach - radius) * easeToRail(end - angle);
    outline.push([hx + reach * Math.cos(angle), hz + reach * Math.sin(angle)]);
  }
  return outline.map(([u, v]) => [Math.sign(pocket.x) * u, Math.sign(pocket.z) * v]);
}

export function sideHousingOutline(table, pocket, height = RAIL_CAP_TOP) {
  const side = Math.sign(pocket.z);
  const outer = tableOuterSize(table).width / 2 - RAIL_CAP_MARGIN;
  const neck = pocket.mouth / 2 + SIDE_CAP_OUTSET;
  const center = Math.abs(pocket.hole.z);
  const reach = Math.min(pocketCapRadius(pocket, height), outer - center - 0.003);
  const start = Math.acos(neck / reach);
  const outline = [[neck, outer]];
  for (let step = 0; step <= 32; step++) {
    const angle = start + (Math.PI - 2 * start) * step / 32;
    outline.push([reach * Math.cos(angle), center + reach * Math.sin(angle)]);
  }
  outline.push([-neck, outer]);
  return outline.map(([x, z]) => [x, side * z]);
}

function rayInterval(origin, direction, min, max) {
  if (Math.abs(direction) < 1e-9) {
    return origin >= min && origin <= max ? [-Infinity, Infinity] : [Infinity, -Infinity];
  }
  const first = (min - origin) / direction;
  const second = (max - origin) / direction;
  return [Math.min(first, second), Math.max(first, second)];
}

function cueObstruction(table, contact, behind, length, pitch, segments) {
  const noseRadius = 0.0065;
  const outer = tableOuterSize(table);
  const run = length * Math.cos(pitch);
  const incline = Math.tan(pitch);
  let clearDistance = Infinity;

  for (const segment of segments) {
    const { axis, edge, side, min, max } = segment;
    const normal = axis === 'x' ? 'z' : 'x';
    const border = (normal === 'z' ? outer.width : outer.length) / 2 - edge;
    const origin = side * contact[normal] - edge;
    const direction = side * behind[normal];
    const [alongStart, alongEnd] = rayInterval(contact[axis], behind[axis],
      min - noseRadius - cushionJaw(segment, 'min').radius, max + noseRadius + cushionJaw(segment, 'max').radius);
    const bands = [
      [CUSHION_PROFILE[1], CUSHION_PROFILE[2]],
      [CUSHION_PROFILE[2], CUSHION_PROFILE[3]],
      [[RAIL_CAP_INNER_EDGE - 0.005, RAIL_CAP_TOP], [border, RAIL_CAP_TOP]],
    ];

    for (const [[inner, innerY], [outer, outerY]] of bands) {
      const [normalStart, normalEnd] = rayInterval(origin, direction, inner - noseRadius, outer + noseRadius);
      const start = Math.max(alongStart, normalStart, 0);
      const end = Math.min(alongEnd, normalEnd, run);
      if (start > end) continue;

      // The rail surface is linear in each band. Its endpoints and the two expanded shoulders bound the lift.
      const samples = [start, end, ...rayInterval(origin, direction, inner, outer)
        .filter(distance => distance > start && distance < end)];
      for (const distance of samples) {
        const across = Math.max(0, Math.min(1, (origin + direction * distance - inner) / (outer - inner)));
        const railHeight = innerY + (outerY - innerY) * across;
        const clearance = noseRadius + 0.01 * Math.min(distance + 0.05, 1);
        if (contact.y + incline * distance < railHeight + clearance) clearDistance = Math.min(clearDistance, start);
      }
    }
  }
  return clearDistance;
}

export function cuePose(table, shaft, tipRatio, length = CUE_LENGTH) {
  const behind = { x: -Math.cos(shaft.angle), z: -Math.sin(shaft.angle) };
  const segments = cushionSegments(table);
  const distanceAt = (pitch) => {
    const contact = cueTipPosition({ ...shaft, gap: 0, pitch }, table.radius, tipRatio);
    return cueObstruction(table, contact, behind, length, pitch, segments);
  };
  let pitch = Math.max(MIN_CUE_PITCH, Math.min(MAX_CUE_PITCH, shaft.pitch || 0));
  let clearDistance = distanceAt(pitch);
  if (Number.isFinite(clearDistance) && pitch < MAX_CUE_PITCH) {
    let low = pitch;
    let high = MAX_CUE_PITCH;
    const obstruction = distanceAt(high);
    if (!Number.isFinite(obstruction)) {
      for (let step = 0; step < 12; step++) {
        const middle = (low + high) / 2;
        if (Number.isFinite(distanceAt(middle))) low = middle;
        else high = middle;
      }
    }
    pitch = high;
    clearDistance = obstruction;
  }

  const contact = cueTipPosition({ ...shaft, gap: 0, pitch }, table.radius, tipRatio);
  // Keep the clearance angle through the backswing and follow-through.
  const maxDepth = clearDistance / Math.cos(pitch);
  const gap = Math.min(shaft.gap, maxDepth);
  return {
    tip: {
      x: contact.x + behind.x * Math.cos(pitch) * gap,
      y: contact.y + Math.sin(pitch) * gap,
      z: contact.z + behind.z * Math.cos(pitch) * gap,
    },
    pitch,
    scale: Math.min(1, (maxDepth - gap) / length),
  };
}

export function cueScaleForEye({ tip, pitch, scale }, length, eye, angle) {
  const dx = eye.x - tip.x;
  const dy = eye.y - tip.y;
  const dz = eye.z - tip.z;
  const along = -(dx * Math.cos(angle) + dz * Math.sin(angle)) * Math.cos(pitch) + dy * Math.sin(pitch);
  if (along <= 0) return scale;
  const distanceSquared = dx * dx + dy * dy + dz * dz - along * along;
  const clearanceSquared = 0.095 ** 2 - distanceSquared;
  if (clearanceSquared <= 0) return scale;
  return Math.max(0, Math.min(scale, (along - Math.sqrt(clearanceSquared)) / length));
}

export function overheadFrame(table, aspect) {
  const outer = tableOuterSize(table);
  const halfHeight = Math.max(outer.length / (aspect * 0.96), outer.width / 0.935) / 2;
  return { halfHeight, distance: 0.067 + halfHeight / Math.tan(35 * Math.PI / 360) };
}

export function firstPersonFrame(table, aspect, cue, angle, cuePitch = 0, stance = 0, watching = 0, strokeLean = 0) {
  const dx = Math.cos(angle);
  const dz = Math.sin(angle);
  const railX = Math.sign(dx) * table.length / 2;
  const railZ = Math.sign(dz) * table.width / 2;
  const rearX = dx === 0 ? Infinity : (cue.x + railX) / dx;
  const rearZ = dz === 0 ? Infinity : (cue.z + railZ) / dz;
  const nearRail = Math.max(0, 1 - Math.min(rearX, rearZ) / 0.32);
  const back = 0.63 - 0.08 * nearRail + 0.12 * stance + 0.025 * strokeLean;
  const elevated = Math.min(1, Math.max(0, (cuePitch - 0.16) / 0.56));
  const lateral = 0.115 * elevated;
  const ahead = 0.4 + 0.17 * stance;
  const centreOffset = Math.max(-0.26, Math.min(0.26, cue.x * dz - cue.z * dx)) * watching;
  return {
    eye: {
      x: cue.x - dx * back - dz * lateral,
      y: 0.2 + 0.09 * nearRail + 0.13 * elevated + 0.28 * stance - 0.012 * strokeLean,
      z: cue.z - dz * back + dx * lateral,
    },
    target: { x: cue.x + dx * ahead - dz * centreOffset, y: 0, z: cue.z + dz * ahead + dx * centreOffset },
    fov: 45 + Math.max(0, 1.5 - aspect) * 10 + 5 * elevated + 7 * stance,
  };
}
