import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Game } from '../src/game.js';
import { TABLES, serializeTableProfile, restoreTableProfile, withPocketMouths, withTableResponse } from '../src/table.js';
import { fitTableMeasurements, probeCsv, runTableProbe } from '../src/table-lab.js';

function close(actual, expected, tolerance) {
  assert.ok(Math.abs(actual - expected) < tolerance, `${actual} should be close to ${expected}`);
}

test('the table probes return the rolling distance, rail speed ratio and first rebound height', () => {
  const table = TABLES.duya;
  const roll = runTableProbe(table, 'roll');
  const cushion = runTableProbe(table, 'cushion');
  const drop = runTableProbe(table, 'drop');
  assert.ok(roll.value > 0.63 && roll.value < 0.69);
  assert.ok(cushion.value > 0.6 && cushion.value < 0.95);
  close(drop.value, 0.05, 0.001);
  assert.ok(roll.samples.at(-1).time > 2);
  assert.equal(roll.samples.at(-1).vx, 0);
  assert.ok(cushion.samples.at(-1).vx < 0);
  assert.ok(drop.samples.at(-1).height > 0.049);
});

test('measurements fit independent surface values that are available in a live rack', () => {
  const preset = TABLES.duya;
  const target = withTableResponse(preset, { rolling: 0.126, cushion: 0.84, bed: 0.64 });
  const inputs = Object.fromEntries(['roll', 'cushion', 'drop'].map(kind => [kind, runTableProbe(target, kind).value]));
  const result = fitTableMeasurements(preset, inputs);
  assert.deepEqual(result.errors, {});
  close(result.table.response.rolling, 0.126, 0.001);
  close(result.table.response.cushion, 0.84, 0.002);
  close(result.table.response.bed, 0.64, 0.005);
  const game = new Game('nine', result.table);
  assert.equal(game.physics.response, result.table.response);
  assert.equal(preset.response.rolling, 0.23);
  assert.equal(game.physics.table.sideMouth, preset.sideMouth);
});

test('an unfit measurement gives an error and keeps the entire current profile', () => {
  const preset = TABLES.duya;
  const result = fitTableMeasurements(preset, { roll: 0.97, cushion: 0.99, drop: -4 });
  assert.ok(result.errors.cushion);
  assert.ok(result.errors.drop);
  assert.equal(result.table, preset);
});

test('stored surface and pocket measurements reload without changing the default profile', () => {
  const preset = TABLES.duya;
  const calibrated = withTableResponse(withPocketMouths(preset, 82, 88), { bed: 0.62 });
  const saved = serializeTableProfile(calibrated);
  const restored = restoreTableProfile(preset, saved);
  assert.deepEqual(restored.response, calibrated.response);
  assert.equal(restored.cornerMouth, 0.082);
  assert.equal(restored.sideMouth, 0.088);
  assert.equal(TABLES.duya.response.bed, 0.5);
  assert.equal(restoreTableProfile(preset, '{bad JSON'), preset);
  assert.equal(restoreTableProfile(preset, '{"response":{"bed":7}}'), preset);
});

test('the CSV includes time, position and velocity for each sample and table configuration', () => {
  const table = TABLES.duya;
  const probes = ['roll', 'cushion', 'drop'].map(kind => runTableProbe(table, kind));
  const lines = probeCsv(table, probes).trim().split('\n');
  assert.equal(lines[0], 'table,test,time_s,x_m,z_m,height_m,vx_m_s,vy_m_s,vz_m_s,rolling_m_s2,cushion_e,bed_e');
  assert.ok(lines[1].endsWith(',0.230000,0.980000,0.500000'));
  assert.equal(lines.length, 1 + probes.reduce((sum, probe) => sum + probe.samples.length, 0));
  assert.ok(probes.every(({ kind }) => lines.some(line => line.startsWith(`duya,${kind},`))));
});

test('a roll measured at a different initial speed fits the same resistance', () => {
  const preset = TABLES.duya;
  const result = fitTableMeasurements(preset, { rollSpeed: 0.63, roll: 0.63 ** 2 / (2 * 0.126) });
  assert.deepEqual(result.errors, {});
  close(result.table.response.rolling, 0.126, 1e-9);
});
