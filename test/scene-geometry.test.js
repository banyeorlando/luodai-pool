import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DoubleSide, MeshBasicMaterial, Raycaster, Vector3 } from 'three';
import * as geometry from '../src/scene-geometry.js';
import { cushionMesh } from '../src/scene.js';
import { TABLES, withPocketMouths } from '../src/table.js';

const table = { length: 2.54, width: 1.27, cornerMouth: 0.092, sideMouth: 0.098 };

test('preserves six pocket openings exactly at the cushion nose', () => {
  assert.equal(typeof geometry.cushionSegments, 'function');
  const segments = geometry.cushionSegments(table);
  const long = segments.filter(({ axis, side }) => axis === 'x' && side === 1);
  const short = segments.filter(({ axis, side }) => axis === 'z' && side === 1);
  const right = long.find(({ min }) => min > 0);
  const topRight = short[0];

  assert.equal(segments.length, 6);
  const left = long.find(({ max }) => max < 0);
  const leftJaw = geometry.cushionJaw(left, 'max');
  const rightJaw = geometry.cushionJaw(right, 'min');
  const sideGap = Math.hypot(leftJaw.x - rightJaw.x, leftJaw.z - rightJaw.z) - leftJaw.radius - rightJaw.radius;
  assert.ok(Math.abs(sideGap - table.sideMouth) < 1e-10);
  assert.ok(rightJaw.radius >= 0.020, 'the side pocket has a broad rounded shoulder');
  const first = geometry.cushionJaw(right, 'max');
  const second = geometry.cushionJaw(topRight, 'max');
  const cornerGap = Math.hypot(first.x - second.x, first.z - second.z) - first.radius - second.radius;
  assert.ok(first.radius >= 0.020);
  assert.ok(Math.abs(cornerGap - table.cornerMouth) < 1e-10);
});

test('the visible cushion follows the photographed cheek on both sides of every Duya pocket', () => {
  const table = TABLES.duya;
  const material = new MeshBasicMaterial({ side: DoubleSide });
  const meshes = geometry.cushionSegments(table).map(rail => cushionMesh(table, rail, material));
  const ray = new Raycaster(new Vector3(), new Vector3(0, -1, 0));
  // Distances along and across the pocket axis, in mm, after registering the throat and rail cap.
  const corner = [[-44, 50.3], [-36, 47.3], [-24, 43.9]];
  const middle = [[15, 67.4], [33, 54.2], [50, 47.3]];
  for (const { index, x, z, nx, nz } of geometry.pocketLayout(table)) {
    for (const [depth, halfWidth] of x ? corner : middle) {
      for (const side of [-1, 1]) {
        const hits = offset => {
          const across = side * (halfWidth + offset);
          ray.ray.origin.set(x + (nx * depth + nz * across) / 1000, 1, z + (nz * depth - nx * across) / 1000);
          return ray.intersectObjects(meshes, false).length > 0;
        };
        assert.ok(!hits(-2) && hits(2), `pocket ${index}, side ${side}, depth ${depth} mm`);
      }
    }
  }
  meshes.forEach(mesh => mesh.geometry.dispose());
  material.dispose();
});

test('in top view the rounded jaw flows into the throat without widening again', () => {
  const material = new MeshBasicMaterial({ side: DoubleSide });
  const ray = new Raycaster(new Vector3(), new Vector3(0, -1, 0));
  for (const mouth of [76, 105, null]) {
    const table = mouth ? withPocketMouths(TABLES.duya, mouth, mouth) : TABLES.duya;
    const rails = geometry.cushionSegments(table).filter(rail => rail.side === 1);
    const middleRail = rails.find(rail => rail.axis === 'x' && rail.min > 0);
    const cornerRail = rails.find(rail => rail.axis === 'z');
    const [, , , , middle, corner] = geometry.pocketLayout(table);
    for (const [pocket, rail, end] of [[middle, middleRail, 'min'], [corner, cornerRail, 'max']]) {
      const mesh = cushionMesh(table, rail, material);
      const { x, z, nx, nz } = pocket;
      const jaw = geometry.cushionThroat(table, rail, end).contact;
      const throat = (jaw.x - x) * nx + (jaw.z - z) * nz;
      assert.ok(jaw.length > 0.005, 'there is a straight contact face before the cap joint');
      for (const depth of [0.2, 0.5, 0.9].map(fraction => fraction * jaw.length)) {
        const forward = throat + depth;
        const edge = pocket.mouth / 2;
        const hits = across => {
          ray.ray.origin.set(x + nx * forward + nz * across, 1, z + nz * forward - nx * across);
          return ray.intersectObject(mesh).length > 0;
        };
        assert.ok(!hits(edge - 0.0015), 'the cloth leaves the measured throat clear');
        assert.ok(hits(edge + 0.0015), `${pocket.x === 0 ? 'middle' : 'corner'} jaw flares out ${depth * 1000} mm into the throat`);
      }
      mesh.geometry.dispose();
    }
  }
  material.dispose();
});

function covers(points, x, z) {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [ax, az] = points[i];
    const [bx, bz] = points[j];
    if ((az > z) !== (bz > z) && x < (bx - ax) * (z - az) / (bz - az) + ax) inside = !inside;
  }
  return inside;
}

test('four compact corner caps meet the chamfered rails and leave the pocket centers open', () => {
  assert.equal(typeof geometry.railCapOutline, 'function');
  for (const mouth of [76, 85, 105]) {
    const table = withPocketMouths(TABLES.duya, mouth, 90);
    const pockets = geometry.pocketLayout(table).filter(pocket => pocket.x !== 0);
    assert.equal(pockets.length, 4);
    for (const pocket of pockets) {
      const x = Math.sign(pocket.x);
      const z = Math.sign(pocket.z);
      const points = geometry.cornerHousingOutline(table, pocket);
      assert.ok(points.every(point => point.every(Number.isFinite)));
      assert.ok(covers(points, x * 1.385, z * 0.747), 'the rounded outer bridge extends past the pocket');
      const long = geometry.cushionSegments(table).find(s => s.axis === 'x' && s.side === z && Math.sign(s.min) === x);
      const short = geometry.cushionSegments(table).find(s => s.axis === 'z' && s.side === x);
      for (const [segment, alongSign, joint] of [[long, x, 1.265], [short, z, 0.630]]) {
        const outline = geometry.railCapOutline(table, segment);
        const axis = segment.axis === 'x' ? 0 : 1;
        const seam = outline.filter(point => Math.abs(point[axis] - alongSign * joint) < 1e-9);
        assert.equal(seam.length, 2, 'the outer bamboo edge terminates square against the cap');
        const inner = outline.find(point => Math.abs(point[axis] - alongSign * (joint - 0.024)) < 1e-9);
        assert.ok(inner, 'the inner edge turns away from the opening before reaching the joint');
        assert.ok(seam.some(point => Math.abs(Math.abs(point[1 - axis] - inner[1 - axis]) - 0.024) < 1e-9));
        assert.ok(seam.every(([u, v]) => points.some(([cx, cz]) => Math.hypot(u - cx, v - cz) < 1e-9)));
      }
      assert.equal(covers(points, pocket.hole.x, pocket.hole.z), false);
      assert.equal(covers(points, pocket.x - x * 0.065, pocket.z - z * 0.065), false);
      assert.equal(covers(points, x * 1.405, z * 0.768), false, 'the outside corner is rounded');
      const throat = geometry.pocketBackRadius(pocket, 0.018) + 0.004;
      const backX = pocket.hole.x + pocket.nx * throat;
      const backZ = pocket.hole.z + pocket.nz * throat;
      assert.ok(covers(points, backX, backZ), 'the cap sits above the liner');
      assert.equal(covers(geometry.cornerHousingOutline(table, pocket, -0.031), backX, backZ), false,
        'the metal recedes below the cap as the pocket opens out');
    }
  }
});

test('both center caps close the outer frame behind a free pocket and meet the bamboo at its tapered ends', () => {
  assert.equal(typeof geometry.sideHousingOutline, 'function');
  for (const mouth of [76, 90, 105]) {
    const table = withPocketMouths(TABLES.duya, 85, mouth);
    for (const pocket of geometry.pocketLayout(table).filter(pocket => pocket.x === 0)) {
      const side = Math.sign(pocket.z);
      const cap = geometry.sideHousingOutline(table, pocket);
      assert.ok(covers(cap, 0, side * 0.765));
      assert.ok(!covers(cap, 0, side * 0.705));
      assert.ok(!covers(cap, pocket.hole.x, pocket.hole.z));
      const rails = geometry.cushionSegments(table).filter(s => s.axis === 'x' && s.side === side);
      const width = mouth / 1000;
      for (const rail of rails) {
        const outline = geometry.railCapOutline(table, rail);
        const outer = outline.find(([x, z]) => Math.abs(z) > 0.76 && Math.abs(x) < 0.1);
        const inner = outline.find(([x, z]) => Math.abs(z) < 0.7 && Math.abs(x) < 0.1);
        assert.ok(Math.abs(outer[0]) > width / 2 && Math.abs(outer[0]) < width / 2 + 0.005);
        assert.ok(Math.abs(inner[0]) > Math.abs(outer[0]) + 0.01);
        assert.ok(cap.some(([x, z]) => Math.hypot(x - outer[0], z - outer[1]) < 1e-9));
      }
    }
  }
});

test('the slate cut starts beyond the nose line and mirrors around the table', () => {
  for (const [corner, side] of [[76, 76], [85, 90], [105, 105]]) {
    const table = withPocketMouths(TABLES.duya, corner, side);
    const pockets = geometry.pocketLayout(table);
    const unit = 1e-9;
    for (const pocket of pockets) {
      const { cut, x, z, nx, nz, mouth } = pocket;
      assert.ok(cut, 'the slate edge and rear liner have independent profiles');
      const lip = (cut.x - x) * nx + (cut.z - z) * nz - cut.halfDepth;
      const shelf = lip + (x ? mouth / 2 : 0);
      assert.ok(Math.abs(shelf - (x ? 0.032 : 0.020)) < unit);
      assert.equal(mouth * 1000, x ? corner : side);
      assert.ok(cut.halfDepth * 2 > table.radius * 2);
      const mirror = pockets.find(other => other.x === -x && other.z === -z);
      assert.equal(cut.x, x === 0 ? 0 : -mirror.cut.x);
      assert.equal(cut.z, -mirror.cut.z);
    }
  }
});

test('the outer cabinet uses the preset dimensions and remains in camera frame', () => {
  const cabinet = { ...table, outerLength: 2.92, outerWidth: 1.62 };
  assert.deepEqual(geometry.tableOuterSize(cabinet), { length: 2.92, width: 1.62 });
  const physical = geometry.overheadFrame(cabinet, 0.8);
  const inferred = geometry.overheadFrame(table, 0.8);
  assert.ok(physical.halfHeight > inferred.halfHeight);
});

test('a high right strike contacts the white ball from the shooter’s right', () => {
  const radius = 0.028575;
  const shaft = { x: -0.41, z: 0.13, angle: 0.73, gap: 0, spin: { x: 0.6, y: 0.8 } };
  const tip = geometry.cueTipPosition(shaft, radius, 0.46);
  const dx = tip.x - shaft.x;
  const dy = tip.y - radius;
  const dz = tip.z - shaft.z;
  assert.ok(dx * -Math.sin(shaft.angle) + dz * Math.cos(shaft.angle) > 0);
  assert.ok(dy > 0);
  assert.ok(Math.abs(Math.hypot(dx, dy, dz) - radius) < 1e-12);
});

test('first-person view keeps the camera low directly behind the cue ball', () => {
  assert.equal(typeof geometry.firstPersonFrame, 'function');
  const angle = Math.PI * 0.36;
  const cue = { x: -0.41, z: 0.17 };
  const frame = geometry.firstPersonFrame(table, 1.7, cue, angle);
  const dx = Math.cos(angle);
  const dz = Math.sin(angle);
  const cameraToCueX = cue.x - frame.eye.x;
  const cameraToCueZ = cue.z - frame.eye.z;

  assert.ok(cameraToCueX * dx + cameraToCueZ * dz > 0.4);
  assert.ok(Math.abs(cameraToCueX * dz - cameraToCueZ * dx) < 1e-9);
  assert.ok(Math.abs((frame.target.x - cue.x) * dz - (frame.target.z - cue.z) * dx) < 1e-9);
  assert.ok(frame.eye.y > 0.15 && frame.eye.y < 0.3);
});

test('first-person view clears the rail and keeps the cue ball in frame on a narrow screen', () => {
  const radius = 0.028575;
  const cue = { x: -table.length / 2 + radius, z: 0 };
  const frame = geometry.firstPersonFrame(table, 0.8, cue, 0);
  const cushionPeak = -table.length / 2 - 0.025;
  const overRail = (cue.x - cushionPeak) / (cue.x - frame.eye.x);
  const sightLineY = radius + (frame.eye.y - radius) * overRail;
  const tilt = Math.atan2(frame.target.y - frame.eye.y, frame.target.x - frame.eye.x);
  const sightAngle = Math.atan2(radius - frame.eye.y, cue.x - frame.eye.x);
  assert.ok(sightLineY > 0.052);
  assert.ok(Math.abs(sightAngle - tilt) < frame.fov * Math.PI / 360);
});

test('a cue aimed away from the rail clears it and rotates the strike around the ball', () => {
  const radius = 0.028575;
  const pool = { ...table, radius };
  const rail = -table.length / 2;
  const shaft = { x: rail + 0.075, z: 0.2, angle: 0, gap: 0, spin: { x: 0, y: -1 } };
  const pose = geometry.cuePose(pool, shaft, 0.46, 1.034);
  assert.deepEqual(pose.tip, geometry.cueTipPosition({ ...shaft, pitch: pose.pitch }, radius, 0.46));
  assert.ok(pose.tip.y > geometry.cueTipPosition(shaft, radius, 0.46).y);
  assert.ok(pose.pitch > 0.042);
  assert.equal(pose.scale, 1);
  const height = (out) => pose.tip.y + (pose.tip.x - rail + out) * Math.tan(pose.pitch);
  assert.ok(height(0) > 0.039, 'cue passes above the cushion nose');
  assert.ok(height(0.025) > 0.058, 'cue passes above the cushion crown');
  assert.ok(height(0.061) > 0.060, 'cue passes above the rail cap');
});

test('cue elevation stays fixed through the near-rail backswing and follow-through', () => {
  const radius = 0.028575;
  const pool = { ...table, radius };
  const shaft = { x: -1.18, z: 0.16, angle: 0.3, gap: 0, spin: { x: -0.5, y: -0.65 } };
  const strike = geometry.cuePose(pool, shaft, 0.46, 1.034);
  for (const gap of [0.12, -0.025]) {
    const phase = geometry.cuePose(pool, { ...shaft, gap }, 0.46, 1.034);
    assert.equal(phase.pitch, strike.pitch);
    assert.ok(Math.abs(phase.tip.y - strike.tip.y - Math.sin(strike.pitch) * gap) < 1e-9);
  }
});

test('a low strike frozen to the rail uses a bounded pitch and remains on the ball surface', () => {
  const radius = 0.028575;
  const pool = { ...table, radius };
  const shaft = { x: -table.length / 2 + radius, z: 0.2, angle: 0, gap: 0, spin: { x: 0, y: -1 } };
  const pose = geometry.cuePose(pool, shaft, 0.46, 1.034);
  assert.ok(pose.pitch > 0.042 && pose.pitch < Math.PI / 3);
  assert.ok(pose.scale > 0 && pose.scale <= 1);
  assert.ok(Math.abs(Math.hypot(pose.tip.x - shaft.x, pose.tip.y - radius, pose.tip.z - shaft.z) - radius) < 1e-12);
});

test('a deliberate forty-degree center strike drives down through the upper half', () => {
  const radius = 0.028575;
  const shaft = { x: -0.45, z: 0.2, angle: Math.PI / 3, gap: 0, spin: 0, pitch: Math.PI * 40 / 180 };
  const pose = geometry.cuePose({ ...table, radius }, shaft, 0.46);
  assert.equal(pose.pitch, shaft.pitch);
  assert.ok(pose.tip.y - radius > radius * 0.6);
  assert.ok(Math.abs(Math.hypot(pose.tip.x - shaft.x, pose.tip.y - radius, pose.tip.z - shaft.z) - radius) < 1e-12);
});

test('the first-person camera shows the raised shaft unless it passes close to the eye', () => {
  const length = 1.463;
  const raised = { tip: { x: 0, y: 0.048, z: 0 }, pitch: 0.76, scale: 1 };
  const behind = 0.43;
  const eye = {
    x: -behind * Math.cos(raised.pitch),
    y: raised.tip.y + behind * Math.sin(raised.pitch),
    z: 0,
  };
  assert.equal(geometry.cueScaleForEye(raised, length, { ...eye, z: 0.115 }, 0), 1);
  const scale = geometry.cueScaleForEye(raised, length, eye, 0);
  assert.ok(scale > 0 && scale * length < behind - 0.075);
});

test('the elevated first-person stance keeps the same aim while moving the eye off the cue', () => {
  const cue = { x: -1.21, z: 0.1 };
  const level = geometry.firstPersonFrame(table, 1.7, cue, 0);
  const raised = geometry.firstPersonFrame(table, 1.7, cue, 0, 0.76);
  assert.deepEqual(raised.target, level.target);
  assert.ok(raised.eye.z - level.eye.z > 0.08);
  assert.ok(raised.eye.y - level.eye.y > 0.10);
});

test('overhead play uses at least 93% of the limiting dimension without cutting a pocket', () => {
  const table = TABLES.duya;
  for (const aspect of [0.7, 1, 1.62, 1.82, 2.4, 3.2]) {
    const { halfHeight } = geometry.overheadFrame(table, aspect);
    const fill = Math.max(table.outerLength / (2 * halfHeight * aspect), table.outerWidth / (2 * halfHeight));
    assert.ok(fill >= 0.93 && fill < 0.98, 'insufficient clearance or excessive margins at ' + aspect);
  }
});

test('sights split the cushion evenly, clear every pocket and leave the short rail logo visible', () => {
  assert.equal(typeof geometry.railSights, 'function');
  for (const mouth of [76, 85, 105]) {
    const table = withPocketMouths(TABLES.duya, mouth, mouth);
    const sights = geometry.railSights(table);
    assert.equal(sights.length, 16);
    for (const { x, z } of sights) {
      const end = Math.abs(x) > table.length / 2;
      const across = end ? Math.abs(x) - table.length / 2 : Math.abs(z) - table.width / 2;
      assert.ok(across > geometry.RAIL_CAP_INNER_EDGE && across < 0.125);
      if (end) assert.equal(Math.abs(z), table.width / 4);
      else assert.ok([1, 2, 3].some(i => Math.abs(x) === i * table.length / 8));
      assert.ok(sights.some(other => other.x === -x && other.z === -z));
    }
  }
});
