import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TABLES, withPocketMouths } from '../src/table.js';
import { Game } from '../src/game.js';

test('the DUYA I preset carries the manufacturer inner and outer dimensions', () => {
  const table = TABLES.duya;
  assert.deepEqual([table.length, table.width], [2.54, 1.26]);
  assert.deepEqual([table.outerLength, table.outerWidth], [2.82, 1.55]);
  assert.deepEqual(table.pockets[0], { x: -1.27, z: -0.63 });
  assert.deepEqual(table.pockets[4], { x: 0, z: 0.63 });
});

test('Duya I is the only selectable table', () => {
  assert.deepEqual(Object.keys(TABLES), ['duya']);
  assert.equal(TABLES.duya.cornerMouth, 0.085);
  assert.equal(TABLES.duya.sideMouth, 0.090);
});

test('calibrating a mouth keeps model geometry and is isolated to the new rack', () => {
  const original = TABLES.duya;
  const calibrated = withPocketMouths(original, 81, 89);
  assert.notEqual(calibrated, original);
  assert.equal(calibrated.cornerMouth, 0.081);
  assert.equal(calibrated.sideMouth, 0.089);
  assert.equal(calibrated.width, original.width);
  assert.notEqual(calibrated.cornerMouth, original.cornerMouth);
  assert.equal(withPocketMouths(original, 60, 95), original);

  const game = new Game('nine', calibrated);
  assert.equal(game.table, calibrated);
  assert.equal(game.physics.table, calibrated);
  assert.equal(new Game('eight').physics.table, original);
});
