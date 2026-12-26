import assert from 'node:assert/strict';
import { test } from 'node:test';

test('flat material pixels produce flat normals and the specified roughness', async () => {
  const { materialSurface } = await import('../src/material-surface.js');
  const pixels = new Uint8ClampedArray(8 * 8 * 4).fill(120);
  const maps = materialSurface(pixels, 8, 8, { relief: 2, roughness: 0.75, variation: 0.1 });
  for (let index = 0; index < pixels.length; index += 4) {
    assert.deepEqual([...maps.normals.slice(index, index + 4)], [128, 128, 255, 255]);
    assert.deepEqual([...maps.roughness.slice(index, index + 4)], [191, 191, 191, 255]);
  }
});

test('an elongated grain bends normals across its ridges and separates matte grooves from highlights', async () => {
  const { materialSurface } = await import('../src/material-surface.js');
  const pixels = new Uint8ClampedArray(8 * 8 * 4);
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      const i = (y * 8 + x) * 4;
      const level = Math.round(128 + 70 * Math.sin(x * Math.PI / 4));
      pixels.set([level, level, level, 255], i);
    }
  }
  const maps = materialSurface(pixels, 8, 8, { relief: 2, roughness: 0.6, variation: 0.1 });
  assert.ok(maps.normals[0] < 128);
  assert.ok(maps.normals[4 * 4] > 128);
  assert.equal(maps.normals[1], 128);
  assert.ok(maps.roughness[6 * 4] > maps.roughness[2 * 4]);
});

test('woven cloth detail has gentle slopes in both directions and flattens at a distance', async () => {
  const { clothWeave } = await import('../src/material-surface.js');
  const { normals, roughness, size } = clothWeave();
  assert.ok(size >= 128);
  assert.equal(normals.length, size * size * 4);
  let horizontal = 0;
  let vertical = 0;
  let matte = 0;
  let glossier = 255;
  let maxSlope = 0;
  for (let index = 0; index < normals.length; index += 4) {
    const [x, y, z, a] = normals.subarray(index, index + 4);
    horizontal += x - 127.5;
    vertical += y - 127.5;
    maxSlope = Math.max(maxSlope, Math.hypot(x - 127.5, y - 127.5));
    matte = Math.max(matte, roughness[index + 1]);
    glossier = Math.min(glossier, roughness[index + 1]);
    assert.ok(z > 240 && a === 255);
  }
  assert.ok(Math.abs(horizontal) / (size * size) < 0.3);
  assert.ok(Math.abs(vertical) / (size * size) < 0.3);
  assert.ok(maxSlope > 8 && maxSlope < 45);
  assert.ok(glossier > 205 && matte - glossier > 8);
});

test('swapping a tiny placeholder releases its immutable GPU allocation before uploading the full grain', async () => {
  const { Texture } = await import('three');
  const { replaceTile } = await import('../src/material-surface.js');
  assert.equal(typeof replaceTile, 'function');
  const tile = new Texture({ width: 2, height: 2 });
  let released = 0;
  tile.addEventListener('dispose', () => { released++; });
  const image = { width: 1024, height: 1024 };
  replaceTile(tile, image);
  assert.equal(released, 1);
  assert.equal(tile.image, image);
  assert.equal(tile.version, 1);
  replaceTile(tile, { ...image });
  assert.equal(tile.version, 2);
  assert.equal(released, 1);
});
