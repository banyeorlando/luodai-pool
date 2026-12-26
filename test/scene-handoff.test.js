import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Line2 } from 'three/addons/lines/Line2.js';
import { PoolScene } from '../src/scene.js';
import { DEFAULT_TABLE } from '../src/table.js';
import { approachDistance, railPosition, railWalk } from '../src/walk-view.js';

function stage(cameraAnchor) {
  const path = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]));
  path.computeLineDistances();
  const perspectiveCamera = new THREE.PerspectiveCamera(35, 1.8, 0.025, 50);
  const scene = Object.assign(Object.create(PoolScene.prototype), {
    camera: perspectiveCamera,
    perspectiveCamera,
    topCamera: new THREE.OrthographicCamera(-1, 1, 1, -1, 0.025, 50),
    view: 'first',
    table: DEFAULT_TABLE,
    walkPath: railWalk(DEFAULT_TABLE),
    cameraAnchor,
    placing: null,
    balls: [],
    cue: new THREE.Group(),
    cuePath: path,
    impact: new THREE.Object3D(),
    objectPath: new THREE.Line(path.geometry.clone()),
    positionPath: new Line2(),
    bankPath: new Line2(),
    bankMark: new THREE.Object3D(),
    stopMark: new THREE.Object3D(),
    breakLine: new THREE.Object3D(),
    breakArea: new THREE.Object3D(),
    placement: new THREE.Object3D(),
    placementBall: new THREE.Object3D(),
    practiceMark: new THREE.Group(),
    renderer: { render() {} },
  });
  scene.cue.userData.length = 1.45;
  scene.frameCamera();
  return scene;
}

test('a queued resize updates the drawing buffer on the same call that renders it', () => {
  const scene = stage({ x: -0.635, z: 0, angle: 0 });
  const calls = [];
  scene.host = { clientWidth: 450, clientHeight: 300 };
  scene.needsResize = true;
  scene.renderer = {
    setSize(width, height) { calls.push([width, height]); },
    render() { calls.push('render'); },
  };
  const frame = { balls: [{ id: 0, x: -0.635, z: 0 }], angle: 0 };
  scene.render(frame);
  assert.equal(scene.camera.aspect, 1.5);
  assert.equal(scene.needsResize, false);
  scene.needsResize = true;
  scene.render(frame);
  assert.deepEqual(calls, [[450, 300], 'render', 'render']);
});

test('first-person handoff eases the eye and rotation from the last shot', () => {
  const scene = stage({ x: -0.65, z: 0.14, angle: 0 });
  const from = scene.camera.position.clone();
  const fromDirection = scene.camera.quaternion.clone();
  const cue = { x: 0.4, z: -0.1, angle: Math.PI };
  const goal = stage(cue).camera;

  scene.easeToCue();
  const animating = scene.render({
    balls: [{ id: 0, ...cue }], angle: cue.angle, dt: 1 / 60,
  });

  assert.equal(animating, true);
  assert.ok(scene.camera.position.distanceTo(from) < goal.position.distanceTo(from) * 0.15);
  assert.ok(scene.camera.quaternion.angleTo(fromDirection) < Math.PI * 0.15);
  for (let frame = 0; frame < 30; frame++) scene.frameCamera(1 / 60);
  assert.ok(scene.camera.position.distanceTo(goal.position) < 1e-8);
  assert.ok(scene.camera.quaternion.angleTo(goal.quaternion) < 1e-6);
  assert.equal(scene.cameraTransition, null);
});

test('walking around the table returns along the rail before crouching into the original aim', () => {
  const cue = { x: -0.64, z: 0.16, angle: 0.38 };
  const scene = stage(cue);
  const origin = scene.camera.position.clone();
  const sight = scene.camera.quaternion.clone();
  const frame = { balls: [{ id: 0, ...cue }], angle: cue.angle, dt: 1 / 60 };
  const distance = approachDistance(scene.walkPath, cue, cue.angle) + scene.walkPath.length * 0.43;
  const farSide = railPosition(scene.walkPath, distance);
  const walk = { distance, tilt: -0.06 };

  for (let frameIndex = 0; frameIndex < 60; frameIndex++) scene.render({ ...frame, walk });
  assert.ok(Math.hypot(scene.camera.position.x - farSide.x, scene.camera.position.z - farSide.z) < 1e-8);
  assert.ok(scene.camera.position.y > 0.86);
  assert.deepEqual(scene.cameraAnchor, cue);

  for (let frameIndex = 0; frameIndex < 85; frameIndex++) {
    scene.render(frame);
    if (!scene.cameraTransition?.walkBack) continue;
    const { x, y, z } = scene.camera.position;
    assert.ok(y > 0.86);
    assert.ok(Math.abs(x) > DEFAULT_TABLE.outerLength / 2 || Math.abs(z) > DEFAULT_TABLE.outerWidth / 2);
  }
  assert.ok(scene.camera.position.distanceTo(origin) < 1e-8);
  assert.ok(scene.camera.quaternion.angleTo(sight) < 1e-6);
});

test('reduced-motion walking moves to its new station immediately and yields to ball placement', () => {
  const cue = { x: 0.03, z: 0.36, angle: Math.PI / 2 };
  const scene = stage(cue);
  scene.reducedMotion = true;
  const frame = { balls: [{ id: 0, ...cue }], angle: cue.angle, dt: 1 / 60 };
  scene.render({ ...frame, walk: { distance: 3.3 } });
  const desired = railPosition(scene.walkPath, 3.3);
  assert.equal(scene.camera.position.x, desired.x);
  assert.equal(scene.camera.position.z, desired.z);
  scene.render({ ...frame, walk: { distance: 3.3 }, ballInHand: true });
  assert.equal(scene.camera.position.x, 0);
  assert.equal(scene.camera.position.z, 0);
  assert.ok(scene.camera.position.y > 2);
});

test('looking at a ball while rounding a corner keeps the standing eye on the track', () => {
  const cue = { x: -0.64, z: 0.16, angle: 0.38 };
  const scene = stage(cue);
  const frame = { balls: [{ id: 0, ...cue }], angle: cue.angle, dt: 1 / 60 };
  for (let frameIndex = 0; frameIndex < 45; frameIndex++) scene.render({ ...frame, walk: { distance: 2.54 } });
  const walk = { distance: 4.24, focus: { x: 0.11, y: DEFAULT_TABLE.radius, z: -0.47 } };
  for (let frameIndex = 0; frameIndex < 50; frameIndex++) {
    scene.render({ ...frame, walk });
    const point = railPosition(scene.walkPath, scene.walkPose.distance);
    assert.ok(Math.hypot(scene.camera.position.x - point.x, scene.camera.position.z - point.z) < 1e-8);
  }
});

test('computer aiming keeps the cue visible with no player guide overlay', () => {
  const cue = { x: 0.2, z: 0.05, angle: 0 };
  const scene = stage(cue);

  scene.render({
    balls: [{ id: 0, ...cue }], angle: cue.angle, computerAiming: true,
  });

  assert.equal(scene.cue.visible, true);
  assert.equal(scene.cuePath.visible, false);
  assert.equal(scene.impact.visible, false);
  assert.equal(scene.objectPath.visible, false);
});

test('standing up raises the eye along the same line as the shot', () => {
  const cue = { x: -0.31, z: 0.17, angle: -0.43 };
  const scene = stage(cue);
  const low = scene.camera.position.clone();
  for (let frame = 0; frame < 60; frame++) {
    scene.render({ balls: [{ id: 0, ...cue }], angle: cue.angle, stance: 1, dt: 1 / 60 });
  }
  assert.ok(scene.camera.position.y - low.y > 0.22);
  const offsetX = scene.camera.position.x - cue.x;
  const offsetZ = scene.camera.position.z - cue.z;
  assert.ok(Math.abs(offsetZ * Math.cos(cue.angle) - offsetX * Math.sin(cue.angle)) < 1e-8);
});

test('the spectator eye rises after the cue finishes its stroke', () => {
  const cue = { x: -0.635, z: 0, angle: 0 };
  const scene = stage(cue);
  const low = scene.camera.position.y;
  const frame = { balls: [{ id: 0, ...cue }], angle: cue.angle, moving: true, cameraAnchor: cue, dt: 1 / 60 };
  scene.render({ ...frame, stroke: { ...cue, gap: 0.02, spin: 0 } });
  assert.equal(scene.camera.position.y, low);
  scene.render(frame);
  assert.ok(scene.camera.position.y > low && scene.camera.position.y < low + 0.08);
  for (let i = 0; i < 45; i++) scene.render(frame);
  assert.ok(scene.camera.position.y > low + 0.22);
});

test('disabling the aim guide leaves the cue available for aiming', () => {
  const cue = { x: 0.2, z: 0.05, angle: 0 };
  const scene = stage(cue);
  scene.render({ balls: [{ id: 0, ...cue }], angle: cue.angle, aim: { x: 0.4, z: 0.05 }, showGuide: false });
  assert.equal(scene.cue.visible, true);
  assert.equal(scene.cuePath.visible, false);
  assert.equal(scene.impact.visible, false);
});

test('a manual backswing moves the visible tip along the same aim axis', () => {
  const cue = { id: 0, x: -0.35, z: 0.04 };
  const scene = stage({ ...cue, angle: 0 });
  scene.render({ balls: [cue], angle: 0, playerAiming: true, manualGap: 0.03 });
  const near = scene.cue.position.clone();
  scene.render({ balls: [cue], angle: 0, playerAiming: true, manualGap: 0.13 });
  assert.ok(near.x - scene.cue.position.x > 0.095);
  assert.ok(Math.abs(near.z - scene.cue.position.z) < 1e-9);
});

test('first-person eyes subtly settle during a manual draw and return after release', () => {
  const cue = { id: 0, x: -0.35, z: 0.04, angle: 0 };
  const scene = stage(cue);
  const initial = scene.camera.position.clone();
  const frame = { balls: [cue], angle: 0, playerAiming: true, dt: 1 / 60 };
  for (let i = 0; i < 40; i++) scene.render({ ...frame, manualGap: 0.18 });
  const crouched = scene.camera.position.clone();
  assert.ok(initial.x - crouched.x > 0.015);
  assert.ok(initial.y - crouched.y > 0.005);
  assert.equal(initial.z, crouched.z);
  for (let i = 0; i < 80; i++) scene.render(frame);
  assert.ok(scene.camera.position.distanceTo(initial) < 0.001);
});

test('the rendered ball climbs above its shadow during a jump', () => {
  const cue = { x: -0.45, z: 0.05, angle: 0, height: 0.12 };
  const scene = stage(cue);
  const mesh = new THREE.Mesh();
  const shade = new THREE.Mesh();
  scene.balls = [{ mesh, shade }];
  scene.render({ balls: [{ id: 0, ...cue }], angle: cue.angle, cameraAnchor: cue, moving: true });
  assert.ok(Math.abs(mesh.position.y - (DEFAULT_TABLE.radius + cue.height)) < 1e-9);
  assert.ok(shade.position.y < 0.01);
  assert.ok(shade.material.opacity < 1);
});

test('the aim guide renders a rising path instead of a flat segment at an elevated strike', () => {
  const cue = { x: -0.45, z: 0.05, angle: 0 };
  const scene = stage(cue);
  const path = [
    { x: -0.45, z: 0.05, height: 0 },
    { x: -0.20, z: 0.05, height: 0.11 },
    { x: 0.03, z: 0.05, height: 0.02 },
  ];
  scene.render({ balls: [{ id: 0, ...cue }], angle: cue.angle, aim: { ...path[2], path, hit: 1 } });
  const geometry = scene.cuePath.geometry;
  assert.equal(geometry.drawRange.count, path.length);
  assert.ok(geometry.getAttribute('position').getY(1) > 0.1);
  assert.ok(geometry.getAttribute('lineDistance').getX(2) > 0.48);
});

test('the enhanced stop and bank segments clear when switching to classic or hiding guides', () => {
  const cue = { x: -0.45, z: 0.05, height: 0 };
  const contact = { x: -0.1, z: 0.05, height: 0 };
  const bank = { x: 0.3, z: 0.6, height: 0 };
  const end = { x: 0.8, z: 0.1, height: 0 };
  const stop = { x: 0, z: -0.15, height: 0 };
  const scene = stage({ ...cue, angle: 0 });
  const frame = { balls: [{ id: 0, ...cue }], angle: 0, playerAiming: true, aim: { ...contact, hit: 1 } };
  const prediction = { hit: 1, approach: [cue, contact], cuePath: [contact, stop],
    objectPath: [contact, bank], bankPath: [bank, end], stop };
  scene.render({ ...frame, prediction });
  assert.equal(scene.bankPath.geometry.instanceCount, 1);
  assert.equal(scene.positionPath.visible, true);
  assert.equal(scene.bankMark.position.z, bank.z);
  assert.equal(scene.stopMark.position.x, stop.x);
  scene.render(frame);
  assert.ok(scene.cuePath.visible);
  for (const mark of [scene.positionPath, scene.bankPath, scene.stopMark, scene.bankMark]) assert.equal(mark.visible, false);
  scene.render({ ...frame, showGuide: false, prediction });
  assert.equal(scene.cuePath.visible, false);
  assert.equal(scene.stopMark.visible, false);
});

test('reviewing a pot draws the true fall without a shadow and keeps the practice circle anchored', () => {
  const cue = { x: -0.45, z: 0.05, angle: 0 };
  const scene = stage(cue);
  const mesh = new THREE.Mesh();
  const shade = new THREE.Mesh();
  scene.balls = [{ mesh, shade }];
  const frame = {
    balls: [{ id: 0, x: 0, z: 0.6, height: -0.019 }],
    angle: 0,
    practiceZone: { x: 0, z: 0.52, radius: 0.075 },
  };
  scene.render(frame);
  assert.equal(mesh.visible, true);
  assert.equal(shade.visible, false);
  assert.equal(mesh.position.y, DEFAULT_TABLE.radius - 0.019);
  assert.equal(scene.practiceMark.visible, true);
  assert.equal(scene.practiceMark.position.z, 0.52);
  assert.equal(scene.practiceMark.scale.x, 0.075);
  scene.render({ ...frame, balls: [{ ...frame.balls[0], pocketed: true }] });
  assert.equal(mesh.visible, false);
});

test('the camera uses overhead framing until the first-person cue is available', () => {
  const scene = stage(null);
  assert.equal(scene.camera, scene.topCamera);
  assert.equal(scene.view, 'first');

  const cue = { id: 0, x: -0.635, z: 0, angle: 0 };
  scene.render({ balls: [cue], angle: cue.angle });
  assert.equal(scene.camera, scene.perspectiveCamera);
  assert.ok(scene.camera.position.x < cue.x);
});

test('showing the opening placement area temporarily uses an overhead camera', () => {
  const cue = { x: -0.635, z: 0, angle: 0 };
  const scene = stage(cue);
  const original = scene.camera.position.clone();
  const view = { balls: [{ id: 0, ...cue }], angle: cue.angle };

  scene.render({ ...view, breakLine: true, breakPlacement: false });
  assert.equal(scene.breakLine.visible, true);
  assert.equal(scene.breakArea.visible, false);
  assert.ok(scene.camera.position.equals(original));

  scene.render({ ...view, breakLine: true, breakPlacement: true });
  assert.equal(scene.breakArea.visible, true);
  assert.equal(scene.camera.isOrthographicCamera, true);
  assert.equal(scene.camera.position.z, 0);
  assert.equal(scene.view, 'first');

  scene.render({ ...view, breakLine: false, breakPlacement: false });
  assert.equal(scene.breakLine.visible, false);
  assert.equal(scene.breakArea.visible, false);
  assert.equal(scene.camera, scene.perspectiveCamera);
  assert.ok(scene.camera.position.equals(original));
});

test('the overhead camera projects rails, cloth and balls at one scale and aims at the selected point', () => {
  const scene = stage({ x: -0.635, z: 0, angle: 0 });
  scene.perspectiveCamera.aspect = 0.65;
  scene.setView('top');
  assert.equal(scene.camera.isOrthographicCamera, true);
  const cloth = new THREE.Vector3(0.96, 0, 0.4).project(scene.camera);
  const top = new THREE.Vector3(0.96, 0.054, 0.4).project(scene.camera);
  assert.ok(Math.hypot(cloth.x - top.x, cloth.y - top.y) < 1e-9);
  const corner = new THREE.Vector3(1.41, 0.055, 0.775).project(scene.camera);
  assert.ok(Math.abs(corner.x) < 1 && Math.abs(corner.y) < 1);

  const width = 390;
  const height = 600;
  scene.renderer.domElement = { getBoundingClientRect: () => ({ left: 0, top: 0, width, height }) };
  scene.raycaster = new THREE.Raycaster();
  scene.tablePlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -DEFAULT_TABLE.radius);
  scene.pointer = new THREE.Vector2();
  scene.hit = new THREE.Vector3();
  const picked = scene.pointAt((cloth.x + 1) * width / 2, (1 - cloth.y) * height / 2);
  assert.ok(Math.abs(picked.x - 0.96) < 1e-9 && Math.abs(picked.z - 0.4) < 1e-9);
});

test('overhead number assistance faces the player without changing real spin or replay orientation', () => {
  const scene = stage({ x: -0.63, z: 0, angle: 0 });
  scene.setView('top');
  const mesh = new THREE.Mesh();
  scene.balls = [{ mesh: new THREE.Mesh(), shade: new THREE.Mesh() }, { mesh, shade: new THREE.Mesh() }];
  const orientation = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2).toArray();
  const ball = { id: 1, x: 0.45, z: 0, orientation: [...orientation] };
  const frame = { angle: 0, balls: [{ id: 0, x: -0.63, z: 0 }, ball] };
  scene.render(frame);
  const physical = mesh.quaternion.clone();
  scene.render({ ...frame, numberAssist: true, playerAiming: true });
  assert.ok(physical.angleTo(mesh.quaternion) > 1);
  assert.deepEqual(ball.orientation, orientation);
  scene.render({ ...frame, numberAssist: true, moving: true });
  assert.ok(physical.angleTo(mesh.quaternion) < 1e-6);
  scene.render(frame);
  assert.ok(physical.angleTo(mesh.quaternion) < 1e-6);
  scene.setView('first');
  scene.render({ ...frame, numberAssist: true, playerAiming: true });
  assert.ok(physical.angleTo(mesh.quaternion) < 1e-6);
});
