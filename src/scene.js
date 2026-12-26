import * as THREE from 'three';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { ballColor } from './ball-view.js';
import { clothWeave, materialSurface, replaceTile } from './material-surface.js';
import { REST_GAP } from './shot-motion.js';
import { MAX_TIP_OFFSET_RATIO } from './physics.js';
import { lightRoom } from './room.js';
import { reflectTableLamp, shadeCloth } from './table-light.js';
import { breakLineX, DEFAULT_TABLE } from './table.js';
import { approachDistance, railWalk, shortestWalk, standingFrame } from './walk-view.js';
import {
  CUSHION_PROFILE, FLOOR_HEIGHT, POCKET_FRONT_HALF_ANGLE, RAIL_CAP_TOP, TABLE_CORNER_RADIUS,
  cornerHousingOutline, cuePose, cueScaleForEye, cushionSegments, cushionThroat, firstPersonFrame, overheadFrame,
  pocketBackRadius, pocketCapRadius, pocketLayout, railCapOutline, railEdgePoint, railSights, sideHousingOutline, tableOuterSize,
} from './scene-geometry.js';

const baseRadius = DEFAULT_TABLE.radius;
const CLOTH_HEIGHT = 0;
const BALL_FACE = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
const CAMERA_HANDOFF_SECONDS = 0.32;
const BAIZE_URL = new URL('./assets/baize.jpg', import.meta.url).href;
const WALNUT_URL = new URL('./assets/walnut.jpg', import.meta.url).href;
const LEATHER_URL = new URL('./assets/pocket-leather.jpg', import.meta.url).href;
const ASH_URL = new URL('./assets/cue-ash.jpg', import.meta.url).href;

function makeTexture(sizeX, sizeY, paint) {
  const canvas = document.createElement('canvas');
  canvas.width = sizeX;
  canvas.height = sizeY;
  paint(canvas.getContext('2d'), sizeX, sizeY);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  return map;
}

function loadGrain(url, options, anisotropy, invalidate) {
  const { color, repeat, roughness, resolution = 512 } = options;
  const tile = (initial, colorSpace) => {
    const tex = makeTexture(2, 2, (ctx, w, h) => {
      ctx.fillStyle = initial;
      ctx.fillRect(0, 0, w, h);
    });
    tex.colorSpace = colorSpace;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(...repeat);
    tex.anisotropy = anisotropy;
    return tex;
  };
  const map = tile(color, THREE.SRGBColorSpace);
  const normalMap = tile('#8080ff', THREE.NoColorSpace);
  const channel = Math.round(roughness * 255);
  const roughnessMap = tile(`rgb(${channel} ${channel} ${channel})`, THREE.NoColorSpace);
  const upload = (maps, width, height) => {
    for (const [texture, pixels] of [[normalMap, maps.normals], [roughnessMap, maps.roughness]]) {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      canvas.getContext('2d').putImageData(new ImageData(pixels, width, height), 0, 0);
      replaceTile(texture, canvas);
    }
  };
  if (options.weave) {
    const weave = clothWeave();
    normalMap.repeat.setScalar(1 / weave.tileMeters);
    roughnessMap.repeat.copy(normalMap.repeat);
    upload(weave, weave.size, weave.size);
  }
  new THREE.ImageLoader().load(url, image => {
    replaceTile(map, image);
    if (!options.weave) {
      const width = Math.min(resolution, image.naturalWidth);
      const height = Math.min(resolution, image.naturalHeight);
      const source = document.createElement('canvas');
      source.width = width;
      source.height = height;
      const ctx = source.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(image, 0, 0, width, height);
      upload(materialSurface(ctx.getImageData(0, 0, width, height).data, width, height, options), width, height);
    }
    invalidate();
  });
  return { map, normalMap, roughnessMap };
}

function softDisc(stops) {
  return makeTexture(128, 128, (context, w) => {
    const gradient = context.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
    for (const [position, color] of stops) gradient.addColorStop(position, color);
    context.fillStyle = gradient;
    context.fillRect(0, 0, w, w);
  });
}

function feltOutline(w, h, r) {
  const left = -w / 2;
  const right = w / 2;
  const top = h / 2;
  const bottom = -h / 2;
  const shape = new THREE.Shape();
  shape.moveTo(left + r, bottom);
  shape.lineTo(right - r, bottom);
  shape.quadraticCurveTo(right, bottom, right, bottom + r);
  shape.lineTo(right, top - r);
  shape.quadraticCurveTo(right, top, right - r, top);
  shape.lineTo(left + r, top);
  shape.quadraticCurveTo(left, top, left, top - r);
  shape.lineTo(left, bottom + r);
  shape.quadraticCurveTo(left, bottom, left + r, bottom);
  return shape;
}

function cutPockets(shape, pockets, clearance = 0) {
  for (const { cut, nx, nz } of pockets) {
    const opening = new THREE.Path();
    opening.absellipse(cut.x, -cut.z, cut.halfWidth + clearance, cut.halfDepth + clearance,
      0, 2 * Math.PI, true, Math.atan2(nx, nz));
    shape.holes.push(opening);
  }
  return shape;
}

function feltBed(table, pockets) {
  const overhang = CUSHION_PROFILE[3][0] + 0.002;
  const x = table.length / 2 + overhang;
  const z = table.width / 2 + overhang;
  const shape = new THREE.Shape();
  const outline = [
    [0, ['x', -x, 1], ['z', -z, 1]],
    [1, ['z', -z, -1], ['z', -z, 1]],
    [2, ['z', -z, -1], ['x', x, 1]],
    [5, ['x', x, -1], ['z', z, -1]],
    [4, ['z', z, 1], ['z', z, -1]],
    [3, ['z', z, 1], ['x', -x, -1]],
  ];
  for (const [index, start, end] of outline) {
    const { cut, nx, nz } = pockets[index];
    const xPair = [nz * cut.halfWidth, -nx * cut.halfDepth];
    const zPair = [-nx * cut.halfWidth, -nz * cut.halfDepth];
    const angle = ([axis, edge, sign]) => {
      const [[a, b], [c, d]] = axis === 'x' ? [xPair, zPair] : [zPair, xPair];
      const phase = Math.atan2(b, a);
      const span = Math.acos(THREE.MathUtils.clamp((edge - cut[axis]) / Math.hypot(a, b), -1, 1));
      const alongside = candidate => sign * (c * Math.cos(candidate) + d * Math.sin(candidate));
      const first = phase + span;
      const second = phase - span;
      return alongside(first) > alongside(second) ? first : second;
    };
    shape.absellipse(cut.x, -cut.z, cut.halfWidth, cut.halfDepth, angle(start), angle(end), false, Math.atan2(nx, nz));
  }
  shape.closePath();
  return shape;
}

function deckMesh(shape, depth, y, material, bevelSize = 0, turnGrain = false) {
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth,
    steps: 1,
    curveSegments: 16,
    bevelEnabled: bevelSize > 0,
    bevelSize,
    bevelThickness: bevelSize,
    bevelSegments: 3,
  });
  geometry.rotateX(-Math.PI / 2);
  if (turnGrain) {
    const uv = geometry.getAttribute('uv');
    for (let i = 0; i < uv.count; i++) uv.setXY(i, -uv.getY(i), uv.getX(i));
  }
  const mesh = new THREE.Mesh(geometry, material);
  mesh.receiveShadow = true;
  mesh.castShadow = depth >= 0.03;
  mesh.position.y = y;
  return mesh;
}

function pocketCap(table, pocket, material) {
  const levels = [-0.031, RAIL_CAP_TOP];
  const shape = pocket.x ? cornerHousingOutline : sideHousingOutline;
  const rings = levels.map(height => {
    const outline = shape(table, pocket, height);
    return (pocket.x || 1) * pocket.z > 0 ? outline : outline.reverse();
  });
  const vertices = rings.flatMap((ring, level) => ring.flatMap(([x, z]) => [x, levels[level], z]));
  const size = rings[0].length;
  const indices = [];
  for (let i = 0; i < size; i++) {
    const next = (i + 1) % size;
    indices.push(i, next, size + next, i, size + next, size + i);
  }
  for (const [level, ring] of rings.entries()) {
    const start = vertices.length / 3;
    vertices.push(...ring.flatMap(([x, z]) => [x, levels[level], z]));
    const outline = ring.map(([x, z]) => new THREE.Vector2(x, z));
    for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(outline, [])) {
      const [o, u, v] = [outline[a], outline[b], outline[c]];
      const area = (u.x - o.x) * (v.y - o.y) - (u.y - o.y) * (v.x - o.x);
      if ((area < 0) === (level === 1)) indices.push(start + a, start + b, start + c);
      else indices.push(start + a, start + c, start + b);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(geometry, material);
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}

export function cushionMesh(table, segment, material) {
  const min = cushionThroat(table, segment, 'min');
  const max = cushionThroat(table, segment, 'max');
  const endPoints = (end, throat, out, y, inset) => {
    const { sign, corner, turn, alongTangent, depthTangent, tipAlong, tipDepth,
      inside, length, jointInset, taperStart, contact: { radius } } = throat;
    const throatInset = Math.min(out * 0.34, corner ? jointInset * 0.68 : 0.009);
    const rearY = Math.min(y, CUSHION_PROFILE[3][1]);
    const point = (along, depth, height) => {
      const [x, z] = railEdgePoint(segment, segment[end] + sign * along, depth);
      return [x, height, z];
    };
    const jaw = Array.from({ length: 19 }, (_, index) => {
      const fraction = index / 18;
      const angle = turn * fraction;
      const roll = THREE.MathUtils.smoothstep(fraction, 0, 1);
      return point(
        radius * Math.sin(angle) - THREE.MathUtils.lerp(inset, throatInset * depthTangent, roll),
        radius * (1 - Math.cos(angle)) + THREE.MathUtils.lerp(out, throatInset * alongTangent, roll),
        y,
      );
    });
    // Continue along the pocket axis after the tangent. The last short section seats under the cap.
    for (let step = 1; step <= 18; step++) {
      const travel = length * step / 18;
      const blend = THREE.MathUtils.smoothstep(travel, taperStart, length);
      const offset = THREE.MathUtils.lerp(throatInset, jointInset, blend);
      jaw.push(point(tipAlong + travel * alongTangent - offset * depthTangent,
        tipDepth + travel * depthTangent + offset * alongTangent, THREE.MathUtils.lerp(y, rearY, blend)));
    }
    jaw.push(point(sign * (inside[0] - segment[end]), inside[1] + 0.001, rearY));
    return end === 'max' ? jaw : jaw.reverse();
  };
  const profiles = [CUSHION_PROFILE[0], CUSHION_PROFILE[1], [0.004, 0.042, 0.001],
    [0.012, 0.049, 0.003], CUSHION_PROFILE[2]];
  const rings = profiles.map(([out, y, inset]) =>
    [...endPoints('max', max, out, y, inset), ...endPoints('min', min, out, y, inset)]);
  const crown = rings.at(-1);
  const outline = crown.map(([x, , z]) => new THREE.Vector2(x, z));
  const reverse = THREE.ShapeUtils.area(outline) > 0;
  const vertices = rings.flat(2);
  const indices = [];
  const size = crown.length;
  for (let start = 0; start < (rings.length - 1) * size; start += size) {
    for (let index = 0; index < size; index++) {
      const a = start + index;
      const b = start + (index + 1) % size;
      if (reverse) indices.push(a, a + size, b, b, a + size, b + size);
      else indices.push(a, b, a + size, b, b + size, a + size);
    }
  }
  const top = (rings.length - 1) * size;
  for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(outline, [])) {
    const [origin, across, along] = [outline[a], outline[b], outline[c]];
    const area = (across.x - origin.x) * (along.y - origin.y) - (across.y - origin.y) * (along.x - origin.x);
    if (area < 0) indices.push(top + a, top + b, top + c);
    else indices.push(top + a, top + c, top + b);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setIndex(indices);
  const uv = [];
  for (let i = 0; i < vertices.length; i += 3) {
    const [x, y, z] = [vertices[i], vertices[i + 1], vertices[i + 2]];
    uv.push(segment.axis === 'x' ? x : z, (segment.axis === 'x' ? z : x) + y * 0.8);
  }
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.computeVertexNormals();
  const normals = geometry.getAttribute('normal');
  for (let index = top; index < top + size; index++) normals.setXYZ(index, 0, 1, 0);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}

function pocketLiner(pocket, dark, lipCloth, leather, trim, chute) {
  const { hole, cut, nx, nz } = pocket;
  const yaw = Math.atan2(nx, nz);
  const section = [[0.935, -0.024], [0.945, -0.013], [0.968, -0.006], [0.988, -0.002], [1, 0]];
  const profile = section.map(([scale, y]) => new THREE.Vector2(cut.halfDepth * scale, y));
  const roll = new THREE.LatheGeometry(profile, 40, Math.PI - POCKET_FRONT_HALF_ANGLE, 2 * POCKET_FRONT_HALF_ANGLE);
  const position = roll.getAttribute('position');
  const rollUV = roll.getAttribute('uv');
  const colors = [];
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i) * cut.halfWidth / cut.halfDepth;
    const z = position.getZ(i);
    const fade = THREE.MathUtils.smoothstep(position.getY(i), -0.024, 0);
    const shade = THREE.MathUtils.lerp(0.10, 1, fade);
    rollUV.setXY(i, cut.x + nz * x + nx * z, -cut.z + nx * x - nz * z);
    colors.push(shade, shade, shade);
  }
  roll.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  const wall = new THREE.CylinderGeometry(cut.halfDepth * 0.943, cut.halfDepth * 0.81, 0.166, 56, 1, true);
  const inner = new THREE.CircleGeometry(cut.halfDepth * 0.82, 56).rotateX(-Math.PI / 2);
  const tube = new THREE.TorusGeometry(cut.halfDepth * 0.49, 0.003, 6, 36).rotateX(-Math.PI / 2);
  const well = [[roll, lipCloth, 0], [wall, dark, -0.106], [tube, chute, -0.153], [inner, dark, -0.188]]
    .map(([geometry, material, y]) => {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.rotation.y = yaw;
      mesh.scale.x = cut.halfWidth / cut.halfDepth;
      mesh.position.set(cut.x, y, cut.z);
      mesh.receiveShadow = true;
      return mesh;
    });

  const rim = pocketCapRadius(pocket, RAIL_CAP_TOP);
  const linerProfile = [
    [pocketBackRadius(pocket, -0.025), -0.025], [rim - 0.002, 0.021], [rim - 0.008, 0.037],
  ].map(([x, y]) => new THREE.Vector2(x, y));
  const halfArc = pocket.x ? Math.PI * 0.29 : Math.asin(pocket.mouth / (2 * rim));
  const start = yaw - halfArc;
  const collarSurface = new THREE.LatheGeometry(linerProfile, 32, start, 2 * halfArc);
  const lengthAt = [0];
  for (let row = 1; row < linerProfile.length; row++) lengthAt.push(lengthAt[row - 1] + linerProfile[row].distanceTo(linerProfile[row - 1]));
  const uv = collarSurface.getAttribute('uv');
  const arc = 2 * halfArc * rim;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * arc, lengthAt[i % linerProfile.length]);
  const collar = new THREE.Mesh(collarSurface, leather);
  collar.position.set(hole.x, 0, hole.z);
  collar.castShadow = collar.receiveShadow = true;
  const lipProfile = [[rim - 0.008, 0.037], [rim - 0.006, 0.045], [rim - 0.002, 0.052], [rim + 0.001, RAIL_CAP_TOP + 0.0003]]
    .map(([x, y]) => new THREE.Vector2(x, y));
  const lipSurface = new THREE.LatheGeometry(lipProfile, 32, start, 2 * halfArc);
  const lipTrim = new THREE.Mesh(lipSurface, trim);
  lipTrim.position.copy(collar.position);
  return [...well, collar, lipTrim];
}

function pocketNets(pockets) {
  const rows = [[-0.045, 0.95], [-0.063, 0.85], [-0.089, 0.75], [-0.117, 0.64], [-0.153, 0.51]];
  const count = 18;
  const rope = new THREE.CylinderGeometry(0.00095, 0.00095, 1, 5);
  const net = new THREE.InstancedMesh(rope, new THREE.MeshStandardMaterial({
    color: 0x81796a, roughness: 0.98, envMapIntensity: 0.22,
  }), pockets.length * count * 2 * (rows.length - 1));
  const piece = new THREE.Object3D();
  const up = new THREE.Vector3(0, 1, 0);
  const direction = new THREE.Vector3();
  let index = 0;
  const join = (a, b) => {
    direction.subVectors(b, a);
    piece.position.addVectors(a, b).multiplyScalar(0.5);
    piece.scale.y = direction.length() + 0.0015;
    piece.quaternion.setFromUnitVectors(up, direction.normalize());
    piece.updateMatrix();
    net.setMatrixAt(index++, piece.matrix);
  };
  for (const { cut, nx, nz } of pockets) {
    const rings = rows.map(([y, ratio], row) => Array.from({ length: count }, (_, i) => {
      const angle = (i + row / 2) * 2 * Math.PI / count;
      const x = cut.halfWidth * ratio * Math.cos(angle);
      const z = cut.halfDepth * ratio * Math.sin(angle);
      return new THREE.Vector3(cut.x + x * nz + z * nx, y, cut.z - x * nx + z * nz);
    }));
    for (let row = 0; row < rings.length - 1; row++) {
      for (let i = 0; i < count; i++) {
        join(rings[row][i], rings[row + 1][i]);
        join(rings[row][i], rings[row + 1][(i + count - 1) % count]);
      }
    }
  }
  net.receiveShadow = true;
  return net;
}

function railInlay() {
  return makeTexture(128, 128, ctx => {
    ctx.scale(1.28, 1.28);
    ctx.fillStyle = '#ece8df';
    ctx.fill(new Path2D('M4 7H47V96L21 76 11 63V18ZM23 18V60L35 71V18Z'), 'evenodd');
    ctx.fill(new Path2D('M53 7H66V44L79 35V7H97L91 17V64L84 75 53 96V71L65 62V75L79 64V47L53 65Z'));
  });
}

function clothInlay() {
  return makeTexture(512, 88, (ctx, w, h) => {
    ctx.fillStyle = '#eac65a';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '700 67px system-ui, sans-serif';
    ctx.fillText('S800 台尼', w / 2, h / 2, w - 12);
  });
}

function makeTable(table, { baize, walnut, pocketSkin, endMark, clothMark }) {
  const { length, width } = table;
  const pockets = pocketLayout(table);
  const outer = tableOuterSize(table);
  const group = new THREE.Group();
  const wood = new THREE.MeshPhysicalMaterial({
    ...walnut, color: new THREE.Color(1.36, 1.32, 1.40), roughness: 1, anisotropy: 0.29,
    normalScale: new THREE.Vector2(0.75, 0.94), specularIntensity: 0.22,
    clearcoat: 0.14, clearcoatRoughness: 0.33, envMapIntensity: 0.48,
  });
  const shell = new THREE.MeshStandardMaterial({ color: 0x1a1b20, roughness: 0.45, metalness: 0.21 });
  const apron = new THREE.MeshPhysicalMaterial({ color: 0xbc2327, roughness: 0.31, clearcoat: 0.7, clearcoatRoughness: 0.27 });
  const railBand = new THREE.MeshStandardMaterial({ color: 0xb3aeac, roughness: 0.34, metalness: 0.52 });
  const alloy = new THREE.MeshPhysicalMaterial({
    color: 0xab7c46, roughness: 0.47, metalness: 0.64, clearcoat: 0.26, clearcoatRoughness: 0.30,
  });
  const pocketTrim = new THREE.MeshStandardMaterial({ color: 0xc58b56, roughness: 0.43, metalness: 0.39, side: THREE.DoubleSide });
  const chute = new THREE.MeshStandardMaterial({ color: 0x5d211d, roughness: 0.81 });
  const cloth = new THREE.MeshPhysicalMaterial({
    ...baize, roughness: 1, color: new THREE.Color(0.16, 1.32, 2.15), specularIntensity: 0.08, toneMapped: false,
    sheen: 0.09, sheenColor: new THREE.Color(0x277d66), sheenRoughness: 0.86,
  });
  const cushion = cloth.clone();
  cushion.color.multiplyScalar(0.78);
  cushion.side = THREE.DoubleSide;
  const lipCloth = cloth.clone();
  lipCloth.side = THREE.DoubleSide;
  lipCloth.vertexColors = true;
  shadeCloth(cloth, table);
  const dark = new THREE.MeshStandardMaterial({ color: 0x111310, roughness: 0.98, side: THREE.DoubleSide });
  const leather = new THREE.MeshPhysicalMaterial({
    ...pocketSkin, color: new THREE.Color(1.22, 1.16, 1.1), roughness: 1,
    normalScale: new THREE.Vector2(1.16, 1.16), clearcoat: 0.22, clearcoatRoughness: 0.43, side: THREE.DoubleSide,
  });
  const cabinet = (inset, depth, y, material, bevel, clearance = 0) => deckMesh(cutPockets(
    feltOutline(outer.length - inset, outer.width - inset, TABLE_CORNER_RADIUS), pockets, clearance), depth, y, material, bevel);
  group.add(
    cabinet(0.032, 0.109, -0.163, shell, 0.008),
    cabinet(0.010, 0.080, -0.091, apron, 0.004, 0.014),
    cabinet(0.004, 0.003, -0.090, railBand, 0.0008),
    cabinet(0.003, 0.004, -0.013, railBand, 0.0008),
  );

  const backing = feltOutline(outer.length - 0.03, outer.width - 0.03, 0.10);
  group.add(
    deckMesh(cutPockets(backing, pockets, 0.001), 0.016, CLOTH_HEIGHT - 0.032, shell),
    deckMesh(feltBed(table, pockets), 0.015, CLOTH_HEIGHT - 0.015, cloth),
  );

  for (const segment of cushionSegments(table)) {
    const face = new THREE.Shape(railCapOutline(table, segment).map(([x, z]) => new THREE.Vector2(x, -z)));
    group.add(deckMesh(face, RAIL_CAP_TOP - 0.016, 0.013, wood, 0.003, segment.axis === 'z'));
    group.add(cushionMesh(table, segment, cushion));
  }

  for (const pocket of pockets) {
    group.add(...pocketLiner(pocket, dark, lipCloth, leather, pocketTrim, chute), pocketCap(table, pocket, alloy));
  }
  group.add(pocketNets(pockets));

  const sights = railSights(table);
  const diamond = new THREE.CircleGeometry(0.012, 4).rotateX(-Math.PI / 2);
  const markers = new THREE.InstancedMesh(diamond,
    new THREE.MeshStandardMaterial({ color: 0xffdfa1, roughness: 0.42 }), sights.length);
  const transform = new THREE.Matrix4();
  sights.forEach(({ x, z }, index) => {
    const end = Math.abs(x) > length / 2;
    transform.makeScale(end ? 1.25 : 0.75, 1, end ? 0.75 : 1.25);
    markers.setMatrixAt(index, transform.setPosition(x, RAIL_CAP_TOP + 0.0006, z));
  });
  group.add(markers);

  const shield = new THREE.PlaneGeometry(0.047, 0.048).rotateX(-Math.PI / 2);
  const inlay = new THREE.MeshStandardMaterial({ map: endMark, roughness: 0.5, alphaTest: 0.4 });
  for (const side of [-1, 1]) {
    const mark = new THREE.Mesh(shield, inlay);
    mark.rotation.y = side * Math.PI / 2;
    mark.position.set(side * (length / 2 + 0.096), RAIL_CAP_TOP + 0.0006, 0);
    group.add(mark);
  }
  const stamp = new THREE.Mesh(new THREE.PlaneGeometry(0.236, 0.029).rotateX(-Math.PI / 2),
    new THREE.MeshStandardMaterial({ map: clothMark, roughness: 0.96, alphaTest: 0.4 }));
  stamp.rotation.y = Math.PI / 2;
  stamp.position.set(length / 2 + 0.037, 0.0525, 0);
  group.add(stamp);

  for (const x of [-length * 0.366, length * 0.366]) {
    for (const z of [-width * 0.378, width * 0.378]) {
      const leg = deckMesh(feltOutline(0.194, 0.17, 0.025), 0.6, FLOOR_HEIGHT + 0.014, shell, 0.012);
      leg.position.x = x;
      leg.position.z = z;
      const foot = deckMesh(feltOutline(0.219, 0.195, 0.032), 0.027, FLOOR_HEIGHT, wood, 0.004);
      foot.position.x = x;
      foot.position.z = z;
      group.add(leg, foot);
    }
  }

  const spotMaterial = new THREE.MeshBasicMaterial({ color: 0xc1d4bd, transparent: true, opacity: 0.38 });
  const smallCircle = new THREE.CircleGeometry(0.005, 18).rotateX(-Math.PI / 2);
  for (const x of [breakLineX(table), length / 4]) {
    const spot = new THREE.Mesh(smallCircle, spotMaterial);
    spot.position.set(x, 0.0008, 0);
    group.add(spot);
  }
  return group;
}

function makeBallTexture(id) {
  const stripe = id > 8;
  const color = ballColor(id);

  return makeTexture(512, 256, (context, w, h) => {
    context.fillStyle = stripe ? '#f8f5df' : color;
    context.fillRect(0, 0, w, h);
    if (stripe) {
      context.fillStyle = color;
      context.fillRect(0, h * 0.265, w, h * 0.47);
    }
    if (id === 0) return;

    for (const x of [w / 4, 3 * w / 4]) {
      context.fillStyle = '#fffbea';
      context.beginPath();
      context.arc(x, h / 2, 35, 0, 2 * Math.PI);
      context.fill();
      context.fillStyle = '#12151b';
      context.font = `900 ${id > 9 ? 45 : 55}px Arial, sans-serif`;
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.fillText(String(id), x, h / 2 + 2);
      if (id === 6 || id === 9) context.fillRect(x - 10, h / 2 + 23, 20, 3);
    }
  });
}

function makeBalls() {
  const sphere = new THREE.SphereGeometry(baseRadius, 40, 28);
  const shadow = new THREE.PlaneGeometry(0.077, 0.069).rotateX(-Math.PI / 2);
  const contact = new THREE.MeshBasicMaterial({
    map: softDisc([[0, '#051510ea'], [0.42, '#05151084'], [1, '#05151000']]),
    transparent: true,
    depthWrite: false,
    toneMapped: false,
  });
  return Array.from({ length: 16 }, (_, id) => {
    const mesh = new THREE.Mesh(
      sphere,
      reflectTableLamp(new THREE.MeshPhysicalMaterial({
        map: makeBallTexture(id), roughness: 0.16, clearcoat: 0.68, clearcoatRoughness: 0.14,
      })),
    );
    mesh.quaternion.copy(BALL_FACE);
    mesh.visible = false;
    mesh.castShadow = mesh.receiveShadow = true;
    const shade = new THREE.Mesh(shadow, id === 0 ? contact : contact.clone());
    shade.visible = false;
    return { mesh, shade };
  });
}

function makeCue(ash) {
  const cue = new THREE.Group();
  const bands = [
    [0.008, 0.0061, 0.0064, 0x576663],
    [0.019, 0.0064, 0.0069, 0xedddbe],
    [0.705, 0.0069, 0.0116, 0xf4e5cd, ash],
    [0.008, 0.0116, 0.012, 0xb28d64],
    [0.026, 0.012, 0.0123, 0x272322],
    [0.22, 0.0123, 0.0135, 0x643f2a],
    [0.31, 0.0135, 0.0152, 0x282b26],
    [0.15, 0.0152, 0.0158, 0x70462d],
    [0.017, 0.0158, 0.0154, 0x202421],
  ];
  let reached = 0;
  for (const [span, front, back, color, grain] of bands) {
    const geometry = new THREE.CylinderGeometry(front, back, span, grain ? 32 : 24);
    geometry.rotateZ(-Math.PI / 2);
    if (grain) geometry.rotateX(Math.PI / 2);
    const surface = grain ? new THREE.MeshPhysicalMaterial({
      ...grain, color, roughness: 1, clearcoat: 0.19, clearcoatRoughness: 0.37, envMapIntensity: 0.67,
    }) : new THREE.MeshStandardMaterial({ color, roughness: 0.46 });
    const section = new THREE.Mesh(geometry, surface);
    section.castShadow = true;
    section.userData.start = reached;
    section.userData.span = span;
    section.position.x = -reached - span / 2;
    reached += span;
    cue.add(section);
  }
  cue.userData.length = reached;
  return cue;
}

function setVisibleCueLength(cue, length) {
  for (const section of cue.children) {
    const { start, span } = section.userData;
    const visible = Math.max(0, Math.min(span, length - start));
    section.visible = visible > 0.001;
    section.scale.x = visible / span;
    section.position.x = -start - visible / 2;
  }
}

function makePath(color, opacity, points = 2) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(points * 3), 3));
  geometry.setAttribute('lineDistance', new THREE.BufferAttribute(new Float32Array(points), 1));
  const material = new THREE.LineDashedMaterial({
    color, opacity, transparent: true, dashSize: 0.023, gapSize: 0.013, depthWrite: false, toneMapped: false,
  });
  const line = new THREE.Line(geometry, material);
  geometry.setDrawRange(0, 2);
  line.frustumCulled = false;
  return line;
}

function movePath(line, x1, z1, x2, z2) {
  const { geometry } = line;
  const position = geometry.attributes.position;
  position.setXYZ(0, x1, 0.0055, z1);
  position.setXYZ(1, x2, 0.0055, z2);
  position.needsUpdate = true;
  const distances = geometry.attributes.lineDistance;
  distances.setX(1, Math.hypot(x2 - x1, z2 - z1));
  distances.needsUpdate = true;
  geometry.setDrawRange(0, 2);
}

function moveElevatedPath(line, points) {
  const { geometry } = line;
  if (geometry.getAttribute('position').count < points.length) {
    geometry.dispose();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(points.length * 3), 3));
    geometry.setAttribute('lineDistance', new THREE.BufferAttribute(new Float32Array(points.length), 1));
  }
  const { position, lineDistance } = geometry.attributes;
  let distance = 0;
  for (const [i, { x, z, height }] of points.entries()) {
    const y = 0.0055 + Math.max(0, height);
    if (i) distance += Math.hypot(x - position.getX(i - 1), y - position.getY(i - 1), z - position.getZ(i - 1));
    position.setXYZ(i, x, y, z);
    lineDistance.setX(i, distance);
  }
  position.needsUpdate = true;
  lineDistance.needsUpdate = true;
  geometry.setDrawRange(0, points.length);
}

function makeRing(inner, outer, color, opacity = 1) {
  const geometry = new THREE.RingGeometry(inner, outer, 56).rotateX(-Math.PI / 2);
  const material = new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, toneMapped: false });
  return new THREE.Mesh(geometry, material);
}

function makeGuideLine(color, dashSize) {
  return new Line2(new LineGeometry(), new LineMaterial({
    color, linewidth: 2.2, dashed: true, dashSize, gapSize: 0.014, transparent: true, depthWrite: false, toneMapped: false,
  }));
}

function drawGuideLine(line, points) {
  if (points.length < 2) return;
  line.geometry.dispose();
  line.geometry = new LineGeometry().setPositions(points.flatMap(({ x, height, z }) => [x, height + 0.006, z]));
  line.computeLineDistances();
}

function disposeObjects(root, keepTextures = false) {
  const geometries = new Set();
  const materials = new Set();
  const maps = new Set();
  root.traverse((object) => {
    if (object.geometry) geometries.add(object.geometry);
    if (object.material) materials.add(object.material);
    if (object.isInstancedMesh || object.shadow) object.dispose();
  });
  for (const geometry of geometries) geometry.dispose();
  for (const material of materials) {
    for (const key of ['map', 'normalMap', 'roughnessMap']) if (material[key]) maps.add(material[key]);
    material.dispose();
  }
  if (!keepTextures) for (const map of maps) map.dispose();
}

export class PoolScene {
  constructor(hostElement, table = DEFAULT_TABLE) {
    this.host = hostElement;
    this.scene = new THREE.Scene();
    this.perspectiveCamera = new THREE.PerspectiveCamera(35, 1, 0.025, 50);
    this.topCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.025, 50);
    this.view = 'first';
    this.cameraAnchor = null;
    this.cameraTransition = null;
    this.walkPose = null;
    this.placing = null;
    this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(1.65, window.devicePixelRatio || 1));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.04;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.domElement.setAttribute('aria-hidden', 'true');
    Object.assign(this.renderer.domElement.style, {
      display: 'block', position: 'absolute', inset: '0', width: '100%', height: '100%',
    });
    this.host.append(this.renderer.domElement);

    const detail = Math.min(12, this.renderer.capabilities.getMaxAnisotropy());
    const redraw = () => { this.needsRender = true; };
    this.maps = {
      baize: loadGrain(BAIZE_URL, {
        color: '#15836b', repeat: [2.2, 2.2], weave: true, roughness: 0.94,
      }, detail, redraw),
      walnut: loadGrain(WALNUT_URL, {
        color: '#523727', repeat: [0.7, 0.6], relief: 2.2, roughness: 0.45, variation: 0.14,
      }, detail, redraw),
      pocketSkin: loadGrain(LEATHER_URL, {
        color: '#2d2520', repeat: [20, 20], relief: 5.4, roughness: 0.62, variation: 0.24, resolution: 256,
      }, detail, redraw),
      ash: loadGrain(ASH_URL, {
        color: '#d4ac79', repeat: [0.62, 1], relief: 1.65, roughness: 0.39, variation: 0.12, resolution: 256,
      }, detail, redraw),
      endMark: railInlay(),
      clothMark: clothInlay(),
    };
    const { environment, lamp } = lightRoom(this.scene, this.renderer, this.maps.walnut.map);
    this.environment = environment;
    this.lamp = lamp;
    this.balls = makeBalls();
    for (const { mesh, shade } of this.balls) this.scene.add(mesh, shade);

    this.cue = makeCue(this.maps.ash);
    this.cuePath = makePath(0xfff8d9, 0.9, 152);
    this.objectPath = makePath(0xffce78, 0.95);
    this.positionPath = makeGuideLine(0x9af0ff, 0.019);
    this.bankPath = makeGuideLine(0xffb34e, 0.046);
    this.stopMark = makeRing(baseRadius * 0.87, baseRadius * 1.15, 0x9af0ff, 1);
    this.bankMark = makeRing(baseRadius * 0.30, baseRadius * 0.52, 0xffb34e, 1);
    this.impact = makeRing(baseRadius * 0.91, baseRadius, 0xfaf5d9, 0.73);
    const clothMark = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    this.breakLine = new THREE.Mesh(clothMark, new THREE.MeshBasicMaterial({
      color: 0xffedc4, opacity: 0.48, transparent: true, depthWrite: false, toneMapped: false,
    }));
    this.breakArea = new THREE.Mesh(clothMark, new THREE.MeshBasicMaterial({
      color: 0x9fe1be, opacity: 0.19, transparent: true, depthWrite: false, toneMapped: false,
    }));
    this.breakLine.visible = this.breakArea.visible = false;
    this.breakLine.renderOrder = 2;
    this.breakArea.renderOrder = 1;
    this.placement = makeRing(baseRadius * 1.08, baseRadius * 1.18, 0x85f0c5, 0.88);
    this.practiceMark = new THREE.Group();
    const circle = new THREE.Mesh(
      new THREE.CircleGeometry(1, 64).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0xffcf84, transparent: true, opacity: 0.13, depthWrite: false, toneMapped: false }),
    );
    const rim = makeRing(0.963, 1, 0xffdc9d, 0.78);
    rim.position.y = 0.001;
    this.practiceMark.add(circle, rim);
    this.practiceMark.visible = false;
    this.placementBall = new THREE.Mesh(
      new THREE.SphereGeometry(baseRadius, 20, 14),
      new THREE.MeshStandardMaterial({ color: 0xf6f8df, transparent: true, opacity: 0.58, depthWrite: false }),
    );
    this.scene.add(this.cue, this.cuePath, this.objectPath, this.positionPath, this.bankPath, this.stopMark, this.bankMark,
      this.impact, this.breakLine, this.breakArea, this.practiceMark,
      this.placement, this.placementBall);

    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this.hit = new THREE.Vector3();
    this.tablePlane = new THREE.Plane(new THREE.Vector3(0, 1, 0));
    this.setTable(table);
    this.needsResize = true;
    this.observer = new ResizeObserver(() => { this.needsResize = true; });
    this.observer.observe(this.host);
  }

  resize() {
    const w = this.host.clientWidth;
    const h = this.host.clientHeight;
    if (!w || !h) return;
    this.needsResize = false;
    if (this.width === w && this.height === h) return;
    this.width = w;
    this.height = h;
    this.renderer.setSize(w, h, false);
    this.perspectiveCamera.aspect = w / h;
    this.frameCamera();
  }

  setTable(table) {
    if (table === this.table) return;
    if (this.tableMesh) {
      this.scene.remove(this.tableMesh);
      disposeObjects(this.tableMesh, true);
    }
    this.table = table;
    this.walkPath = railWalk(table);
    this.walkPose = null;
    this.stopCameraTransition();
    this.tableMesh = makeTable(table, this.maps);
    this.scene.add(this.tableMesh);
    const ballScale = table.radius / baseRadius;
    for (const { mesh, shade } of this.balls) {
      mesh.scale.setScalar(ballScale);
      shade.scale.setScalar(ballScale);
    }
    for (const marker of [this.impact, this.stopMark, this.bankMark, this.placement, this.placementBall]) marker.scale.setScalar(ballScale);
    const lineX = breakLineX(table);
    const rearLimit = -table.length / 2 + table.radius;
    this.breakLine.position.set(lineX, CLOTH_HEIGHT + 0.003, 0);
    this.breakLine.scale.set(0.004, 1, table.width);
    this.breakArea.position.set((lineX + rearLimit) / 2, CLOTH_HEIGHT + 0.0015, 0);
    this.breakArea.scale.set(lineX - rearLimit, 1, table.width - 2 * table.radius);
    this.tablePlane.constant = -(CLOTH_HEIGHT + table.radius);
    this.frameCamera();
  }

  easeToCue() {
    if (this.camera !== this.perspectiveCamera || !this.cameraAnchor || this.placing || this.reducedMotion) return;
    this.cameraTransition = {
      eye: this.camera.position.clone(),
      rotation: this.camera.quaternion.clone(),
      fov: this.camera.fov,
      elapsed: 0,
    };
  }

  stopCameraTransition() {
    this.cameraTransition = null;
  }

  updateWalkView(walk, dt) {
    const previous = this.walkPose;
    if (this.view !== 'first' || this.placing) {
      this.walkPose = null;
      return false;
    }
    if (walk) {
      if (!previous) this.easeToCue();
      else if (previous.focus !== walk.focus && (!this.cameraTransition || this.cameraTransition.turnOnly)) {
        this.easeToCue();
        if (this.cameraTransition) this.cameraTransition.turnOnly = true;
      }
      const targetTilt = walk.tilt ?? 0;
      const targetCrouch = walk.crouch ?? 0;
      const blend = this.reducedMotion ? 1 : 1 - Math.exp(-14 * Math.min(dt, 0.1));
      const distance = THREE.MathUtils.lerp(previous?.distance ?? walk.distance, walk.distance, blend);
      const tilt = THREE.MathUtils.lerp(previous?.tilt ?? targetTilt, targetTilt, blend);
      const crouch = THREE.MathUtils.lerp(previous?.crouch ?? targetCrouch, targetCrouch, blend);
      const moving = Math.abs(distance - walk.distance) > 0.001 || Math.abs(tilt - targetTilt) > 0.001
        || Math.abs(crouch - targetCrouch) > 0.001;
      this.walkPose = moving ? { ...walk, distance, tilt, crouch } : { ...walk, tilt: targetTilt, crouch: targetCrouch };
      return moving;
    }
    if (!previous) return false;
    this.walkPose = null;
    this.easeToCue();
    const transition = this.cameraTransition;
    if (!transition || !this.cameraAnchor) return false;
    const station = approachDistance(this.walkPath, this.cameraAnchor, this.cameraAnchor.angle);
    const delta = shortestWalk(this.walkPath, previous.distance, station);
    if (Math.abs(delta) > 0.7) {
      transition.walkBack = { from: previous.distance, crouch: previous.crouch, delta, seconds: 0.21 + 0.09 * Math.abs(delta) };
    }
    return false;
  }

  applyFirstPersonPose({ eye, target, fov }) {
    this.camera.fov = fov;
    this.camera.up.set(0, 1, 0);
    this.camera.position.set(eye.x, eye.y, eye.z);
    this.camera.lookAt(target.x, target.y, target.z);
  }

  frameFirstPerson(dt) {
    const { camera, table, cameraAnchor: cue, walkPath } = this;
    const transition = this.cameraTransition;
    if (transition) transition.elapsed += Math.max(0, Math.min(dt, 0.05));
    const route = transition?.walkBack;
    if (route) {
      const progress = Math.min(1, transition.elapsed / route.seconds);
      const ease = progress * progress * (3 - 2 * progress);
      this.applyFirstPersonPose(standingFrame(walkPath, camera.aspect, {
        distance: route.from + route.delta * ease, tilt: -0.07, crouch: route.crouch * (1 - Math.min(1, progress * 3)),
      }));
      camera.quaternion.slerp(transition.rotation, 1 - Math.min(1, 4 * progress));
      if (progress < 1) return;
      transition.eye.copy(camera.position);
      transition.rotation.copy(camera.quaternion);
      transition.fov = camera.fov;
      transition.elapsed -= route.seconds;
      delete transition.walkBack;
    }

    const pose = this.walkPose ? standingFrame(walkPath, camera.aspect, this.walkPose) : firstPersonFrame(
      table, camera.aspect, cue, cue.angle, this.cuePitch, this.headHeight, this.watching, this.strokeLean,
    );
    this.applyFirstPersonPose(pose);
    if (transition) {
      const progress = Math.min(1, transition.elapsed / CAMERA_HANDOFF_SECONDS);
      const eased = progress * progress * (3 - 2 * progress);
      if (!transition.turnOnly) camera.position.lerp(transition.eye, 1 - eased);
      camera.quaternion.slerp(transition.rotation, 1 - eased);
      camera.fov = THREE.MathUtils.lerp(transition.fov, pose.fov, eased);
      if (progress === 1) this.stopCameraTransition();
    }
  }

  frameCamera(dt = 0) {
    const { perspectiveCamera, topCamera, cameraAnchor, table, view } = this;
    const firstPerson = view === 'first' && !this.placing && (cameraAnchor || this.walkPose);
    const camera = this.camera = firstPerson ? perspectiveCamera : topCamera;
    if (this.lamp) this.lamp.visible = Boolean(firstPerson);
    if (firstPerson) this.frameFirstPerson(dt);
    else {
      this.stopCameraTransition();
      const aspect = perspectiveCamera.aspect;
      const { distance, halfHeight } = overheadFrame(table, aspect);
      camera.left = -halfHeight * aspect;
      camera.right = halfHeight * aspect;
      camera.top = halfHeight;
      camera.bottom = -halfHeight;
      camera.up.set(0, 0, -1);
      camera.position.set(0, distance, 0);
      camera.lookAt(0, 0, 0);
    }
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
  }

  setView(view) {
    this.stopCameraTransition();
    if (view !== 'first') this.walkPose = null;
    this.view = view;
    this.frameCamera();
  }

  pointAt(clientX, clientY) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    this.pointer.set((clientX - rect.left) / rect.width * 2 - 1, 1 - (clientY - rect.top) / rect.height * 2);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const point = this.raycaster.ray.intersectPlane(this.tablePlane, this.hit);
    return point ? { x: point.x, z: point.z } : null;
  }

  render({
    balls, angle, aim, prediction, computerAiming, moving, ballInHand, placement, editingBall = null, breakLine, breakPlacement,
    spin = 0, charge = null, manualGap = null, stroke = null, cameraAnchor = null,
    playerAiming, pitch = 0, showGuide = true, numberAssist = false, stance = 0, dt = 0, walk, practiceZone, replayTrail,
  }) {
    this.needsRender = false;
    if (this.needsResize) this.resize();
    const { radius } = this.table;
    const ballHeight = CLOTH_HEIGHT + radius;
    const wasPlacing = this.placing;
    this.placing = editingBall !== null ? 'layout' : breakPlacement ? 'break' : ballInHand ? 'free' : null;
    this.breakLine.visible = Boolean(breakLine || breakPlacement);
    this.breakArea.visible = Boolean(breakPlacement);
    let animating = false;
    for (const [id, visual] of this.balls.entries()) {
      const ball = balls.find((item) => item.id === id);
      if (numberAssist && id && this.view === 'top' && !moving && !stroke) visual.mesh.quaternion.copy(BALL_FACE);
      else if (ball?.orientation) visual.mesh.quaternion.fromArray(ball.orientation).multiply(BALL_FACE);
      const movingCue = id === 0 && this.placing && this.placing !== 'layout' && placement;
      const draggingBall = id === editingBall && placement?.dragging;
      const visible = Boolean(ball && !ball.pocketed && !movingCue && !draggingBall);
      visual.mesh.visible = visual.shade.visible = visible;
      if (!visible) continue;

      const elevation = ball.height ?? 0;
      visual.mesh.position.set(ball.x, ballHeight + elevation, ball.z);
      if (elevation < 0 || Math.abs(ball.x) >= this.table.length / 2 || Math.abs(ball.z) >= this.table.width / 2)
        visual.shade.visible = false;
      visual.shade.position.set(ball.x + 0.004, 0.001, ball.z + 0.002);
      const shadowSpread = 1 + Math.max(0, elevation) * 3.5;
      visual.shade.scale.setScalar(radius / baseRadius * shadowSpread);
      visual.shade.material.opacity = 1 / shadowSpread;
    }

    const cue = balls.find((ball) => ball.id === 0);
    this.cameraAnchor = cameraAnchor ?? (cue && !cue.pocketed ? { x: cue.x, z: cue.z, angle } : this.cameraAnchor);
    const walking = this.updateWalkView(walk, dt);
    animating ||= walking;
    if (this.view === 'first') {
      const observe = moving && cameraAnchor && !stroke && !this.reducedMotion ? 1 : 0;
      const blend = this.reducedMotion ? 1 : 1 - Math.exp(-9 * Math.min(dt, 0.1));
      const height = Math.max(stance, observe);
      const requestedGap = manualGap ?? (stroke?.motion ? stroke.gap : REST_GAP);
      const lean = this.reducedMotion || this.placing ? 0 : THREE.MathUtils.clamp((requestedGap - REST_GAP) / 0.16, 0, 1);
      this.headHeight = THREE.MathUtils.lerp(this.headHeight ?? 0, height, blend);
      this.watching = THREE.MathUtils.lerp(this.watching ?? 0, observe, blend);
      this.strokeLean = THREE.MathUtils.lerp(this.strokeLean ?? 0, lean, blend);
      animating ||= Math.abs(this.headHeight - height) > 0.002 || Math.abs(this.watching - observe) > 0.002
        || Math.abs(this.strokeLean - lean) > 0.003;
    }

    const aiming = Boolean((computerAiming || (!this.walkPose && (aim || playerAiming))) &&
      cue && !cue.pocketed && !moving && !this.placing && !stroke);
    const shaft = stroke ?? (aiming ? {
      x: cue.x, z: cue.z, angle, gap: manualGap ?? (REST_GAP + 0.055 * (charge ?? 0)), spin, pitch: aim?.pitch ?? pitch,
    } : null);
    const length = this.cue.userData.length;
    const pose = shaft ? cuePose(this.table, shaft, MAX_TIP_OFFSET_RATIO, length) : null;
    if (pose) this.cuePitch = pose.pitch;
    else if (!cameraAnchor) this.cuePitch = 0;
    if (this.view === 'first' || this.placing !== wasPlacing) this.frameCamera(dt);

    this.cue.visible = Boolean(pose);
    if (pose) {
      const { tip, pitch } = pose;
      const scale = this.view === 'first'
        ? cueScaleForEye(pose, length, this.camera.position, shaft.angle)
        : pose.scale;
      this.cue.position.set(tip.x, CLOTH_HEIGHT + tip.y, tip.z);
      this.cue.rotation.set(0, -shaft.angle, -pitch, 'YXZ');
      setVisibleCueLength(this.cue, scale * length);
      this.cue.visible = scale > 0;
    }

    const guide = Boolean(showGuide && aim && aiming && !this.walkPose);
    const extended = guide && prediction;
    const trailVisible = (replayTrail?.length ?? 0) > 1;
    this.cuePath.visible = guide || trailVisible;
    this.impact.visible = guide && aim.reachable !== false && (!aim.path || aim.hit !== null);
    this.objectPath.visible = false;
    this.positionPath.visible = Boolean(extended && prediction.cuePath.length > 1);
    this.bankPath.visible = Boolean(extended && prediction.bankPath.length > 1);
    this.bankMark.visible = this.bankPath.visible;
    this.stopMark.visible = Boolean(extended && prediction.stop);
    if (trailVisible) {
      this.cuePath.material.color.setHex(0xf5c979);
      if (this.drawnReplayTrail !== replayTrail) moveElevatedPath(this.cuePath, replayTrail);
    } else if (extended) {
      this.cuePath.material.color.setHex(prediction.offTable || prediction.illegalJump ? 0xff987f : 0xfff8d9);
      this.impact.visible = prediction.hit !== null;
      this.objectPath.visible = prediction.objectPath.length > 1;
      this.objectPath.material.color.setHex(prediction.objectPocket == null || this.bankPath.visible ? 0xffce78 : 0xadf4ca);
      if (this.drawnPrediction !== prediction) {
        moveElevatedPath(this.cuePath, prediction.approach);
        drawGuideLine(this.positionPath, prediction.cuePath);
        moveElevatedPath(this.objectPath, prediction.objectPath);
        drawGuideLine(this.bankPath, prediction.bankPath);
        const contact = prediction.approach.at(-1);
        this.impact.position.set(contact.x, 0.005 + contact.height, contact.z);
        const bank = prediction.bankPath[0];
        if (bank) this.bankMark.position.set(bank.x, 0.007, bank.z);
        if (prediction.stop) this.stopMark.position.set(prediction.stop.x, 0.008, prediction.stop.z);
      }
    } else if (guide) {
      this.cuePath.material.color.setHex(aim.offTable || aim.illegalJump ? 0xff987f : aim.path ? 0xffd990 : 0xfff8d9);
      if (aim.path) {
        moveElevatedPath(this.cuePath, aim.path);
      } else {
        const horizontal = Math.cos(angle);
        const lateral = Math.sin(angle);
        movePath(this.cuePath, cue.x + horizontal * radius, cue.z + lateral * radius, aim.x, aim.z);
      }
      this.impact.position.set(aim.x, 0.005 + (aim.height ?? 0), aim.z);
      const target = balls.find((ball) => ball.id === aim.hit);
      const end = aim.objectEnd;
      if (target && aim.objectDirection && end && Math.hypot(end.x - target.x, end.z - target.z) > radius) {
        const { x, z } = aim.objectDirection;
        this.objectPath.visible = true;
        this.objectPath.material.color.setHex(aim.objectPocket == null ? 0xffce78 : 0xadf4ca);
        movePath(this.objectPath, target.x + x * radius, target.z + z * radius, end.x, end.z);
      }
    }
    this.drawnPrediction = extended || null;
    this.drawnReplayTrail = trailVisible ? replayTrail : null;
    this.practiceMark.visible = Boolean(practiceZone);
    if (practiceZone) {
      this.practiceMark.position.set(practiceZone.x, 0.002, practiceZone.z);
      this.practiceMark.scale.setScalar(practiceZone.radius);
    }

    this.placement.visible = Boolean(this.placing && placement);
    this.placementBall.visible = this.placement.visible;
    if (this.placement.visible) {
      const { x, z, valid } = placement;
      this.placement.position.set(x, 0.0045, z);
      this.placement.material.color.setHex(valid ? 0x81eab9 : 0xff917e);
      this.placementBall.position.set(x, ballHeight, z);
      const map = editingBall === null ? null : this.balls[editingBall].mesh.material.map;
      if (this.placementBall.material.map !== map) {
        this.placementBall.material.map = map;
        this.placementBall.quaternion.copy(BALL_FACE);
        this.placementBall.material.needsUpdate = true;
      }
      this.placementBall.material.color.setHex(valid ? 0xf1f6dd : 0xf19080);
    }
    this.renderer.render(this.scene, this.camera);
    return animating || Boolean(this.cameraTransition);
  }

  dispose() {
    this.observer.disconnect();
    disposeObjects(this.scene);
    this.environment.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
