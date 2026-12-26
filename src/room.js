import * as THREE from 'three';
import { FLOOR_HEIGHT } from './scene-geometry.js';
import { DIFFUSER_OFFSET, DIFFUSER_WIDTH, TABLE_LAMP } from './table-light.js';

function box(scene, material, size, position) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), material);
  mesh.position.set(...position);
  scene.add(mesh);
  return mesh;
}

function wallLightWash() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createRadialGradient(64, 50, 2, 64, 63, 62);
  gradient.addColorStop(0, '#ffffffb8');
  gradient.addColorStop(0.32, '#ffffff6a');
  gradient.addColorStop(0.69, '#ffffff1e');
  gradient.addColorStop(1, '#ffffff00');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 128, 128);
  return new THREE.Mesh(new THREE.PlaneGeometry(1.30, 1.07), new THREE.MeshBasicMaterial({
    color: 0xecc49d, map: new THREE.CanvasTexture(canvas), opacity: 0.48, transparent: true,
    depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, toneMapped: false,
  }));
}

export function lightRoom(scene, renderer, wood) {
  scene.background = new THREE.Color(0x151d1b);
  const panorama = new THREE.Scene();
  panorama.background = scene.background;
  const bounceLight = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.84, 0.8, 0.72) });
  box(panorama, bounceLight, [4.0, 0.04, 2.1], [0, 2.1, 0]);
  const sideLight = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.30, 0.42, 0.39) });
  box(panorama, sideLight, [3.8, 0.9, 0.01], [-0.24, 0.64, -2.3]);
  const generator = new THREE.PMREMGenerator(renderer);
  const environment = generator.fromScene(panorama, 0.025, 0.1, 15, { size: 128 });
  for (const mesh of panorama.children) {
    mesh.geometry.dispose();
    mesh.material.dispose();
  }
  generator.dispose();
  scene.environment = environment.texture;
  scene.environmentIntensity = 0.63;

  const walls = new THREE.MeshStandardMaterial({ color: 0x303835, emissive: 0x131815, roughness: 0.94 });
  const wainscot = new THREE.MeshStandardMaterial({ color: 0x433328, emissive: 0x21170f, roughness: 0.79 });
  const trim = new THREE.MeshStandardMaterial({ color: 0x2d261f, roughness: 0.62 });
  const slat = new THREE.MeshStandardMaterial({ color: 0x594233, roughness: 0.75, map: wood });
  const floor = new THREE.MeshStandardMaterial({ color: 0x232b34, roughness: 0.93 });
  box(scene, floor, [9, 0.04, 7], [0, FLOOR_HEIGHT - 0.02, 0]).receiveShadow = true;
  const slats = new THREE.InstancedMesh(new THREE.BoxGeometry(0.034, 1.06, 0.025), slat, 224);
  const piece = new THREE.Object3D();
  let index = 0;
  for (const endWall of [true, false]) {
    const halfRoom = endWall ? 4.1 : 3.08;
    const long = endWall ? 6.28 : 8.28;
    for (const side of [-1, 1]) {
      const at = (along, height, normal) => endWall ? [side * normal, height, along] : [along, height, side * normal];
      const beam = (width, height, thickness) => endWall ? [thickness, height, width] : [width, height, thickness];
      box(scene, walls, beam(long, 3.55, 0.10), at(0, FLOOR_HEIGHT + 1.775, halfRoom));
      box(scene, wainscot, beam(long, 1.12, 0.04), at(0, FLOOR_HEIGHT + 0.56, halfRoom - 0.065));
      box(scene, trim, beam(long, 0.046, 0.075), at(0, FLOOR_HEIGHT + 1.12, halfRoom - 0.075));
      for (let along = -long / 2 + 0.07; along < long / 2 - 0.04; along += 0.135) {
        piece.position.set(...at(along, FLOOR_HEIGHT + 0.54, halfRoom - 0.096));
        piece.rotation.y = endWall ? Math.PI / 2 : 0;
        piece.updateMatrix();
        slats.setMatrixAt(index++, piece.matrix);
      }
    }
  }
  slats.count = index;
  scene.add(slats);

  const fixture = new THREE.MeshStandardMaterial({ color: 0x211e19, metalness: 0.42, roughness: 0.48 });
  const diffuser = new THREE.MeshBasicMaterial({ color: 0xd7ab78, toneMapped: false });
  const tableDiffuser = new THREE.MeshBasicMaterial({ color: TABLE_LAMP.color, toneMapped: false });
  const lamp = new THREE.Group();
  box(lamp, fixture, [2.62, 0.08, 0.94], [0, 1.39, 0]);
  for (const direction of [-1, 1]) {
    box(lamp, tableDiffuser, [TABLE_LAMP.length, 0.005, DIFFUSER_WIDTH],
      [0, TABLE_LAMP.bottom + 0.0025, direction * DIFFUSER_OFFSET]);
  }
  scene.add(lamp);
  const wash = wallLightWash();
  for (const side of [-1, 1]) {
    for (const offset of [-1.68, 0, 1.68]) {
      box(scene, fixture, [0.39, 0.077, 0.08], [offset, 0.86, side * 3.0]);
      box(scene, diffuser, [0.31, 0.019, 0.026], [offset, 0.84, side * 2.954]);
      const light = wash.clone();
      light.position.set(offset, 0.72, side * 3.028);
      scene.add(light);
    }
    for (const offset of [-1.2, 1.2]) {
      box(scene, fixture, [0.06, 0.092, 0.51], [side * 4, 0.69, offset]);
      box(scene, diffuser, [0.013, 0.016, 0.43], [side * 3.963, 0.68, offset]);
      const light = wash.clone();
      light.position.set(side * 4.048, 0.56, offset);
      light.rotation.y = Math.PI / 2;
      scene.add(light);
    }
  }
  scene.add(new THREE.HemisphereLight(0xebf4ec, 0x554335, 0.62));
  const main = new THREE.DirectionalLight(0xffefd8, 0.97);
  main.position.set(-0.58, 4.2, 0.54);
  main.castShadow = true;
  main.shadow.mapSize.set(1024, 1024);
  Object.assign(main.shadow.camera, { left: -1.8, right: 1.8, top: 1.45, bottom: -1.45, near: 0.4, far: 8 });
  main.shadow.bias = -0.00038;
  main.shadow.normalBias = 0.006;
  main.shadow.radius = 3;
  scene.add(main);
  const fill = new THREE.DirectionalLight(0xb7dcd0, 0.29);
  fill.position.set(1.8, 2, -3.3);
  scene.add(fill);
  for (const x of [-0.67, 0.67]) {
    const overhead = new THREE.SpotLight(0xfff4dd, 2.1, 4.4, 0.92, 0.76);
    overhead.position.set(x, 1.34, 0);
    overhead.target.position.x = x;
    scene.add(overhead, overhead.target);
  }
  return { environment, lamp };
}
