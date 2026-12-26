import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Game } from '../src/game.js';
import { saveRack, restoreRack } from '../src/rack-save.js';
import { TABLES, withPocketMouths, withTableResponse } from '../src/table.js';

function finish(game) {
  for (let i = 0; i < 110 && game.inShot; i++) game.tick(0.25);
  assert.equal(game.inShot, false);
}

const rackTap = () => 0.48;
const shape = game => game.physics.balls.map(({ id, x, z, pocketed, offTable }) => ({ id, x, z, pocketed, offTable }));

test('guide selections round trip and the previous on/off setting still works', () => {
  const game = new Game('nine', TABLES.duya, rackTap);
  for (const guideMode of ['enhanced', 'classic', 'off']) {
    const raw = saveRack(game, { controls: { guideMode } });
    assert.equal(restoreRack(raw).controls.guideMode, guideMode);
  }
  const old = JSON.parse(saveRack(game));
  for (const [guide, mode] of [[false, 'off'], [true, 'enhanced']]) {
    old.controls = { guide };
    assert.equal(restoreRack(JSON.stringify(old)).controls.guideMode, mode);
  }
});

test('restoring a settled game retains profile, turn, balls, scores and camera settings', () => {
  const table = withTableResponse(withPocketMouths(TABLES.duya, 80, 88), { rolling: 0.16 });
  const game = new Game('nine', table, rackTap);
  assert.ok(game.shoot(0.05));
  finish(game);
  assert.equal(game.match.ballInHand, true);
  const stored = saveRack(game, {
    matchup: 'computer', controls: { view: 'top', power: 77, guide: false },
    wins: { computer: { nine: [4, 2] } },
  });
  const restored = restoreRack(stored);
  assert.deepEqual(restored.game.match, game.match);
  assert.deepEqual(shape(restored.game), shape(game));
  assert.deepEqual(restored.game.table.response, table.response);
  assert.equal(restored.game.table.cornerMouth, table.cornerMouth);
  assert.equal(restored.controls.view, 'top');
  assert.equal(restored.controls.power, 77);
  assert.equal(restored.controls.guide, false);
  assert.deepEqual(restored.wins.computer.nine, [4, 2]);
  assert.equal(restored.matchup, 'computer');
});

test('an older rack keeps ball positions and scores when it moves to Duya', () => {
  const game = new Game('nine', TABLES.duya, rackTap);
  assert.ok(game.shoot(0.05));
  finish(game);
  const saved = JSON.parse(saveRack(game, { wins: { local: { nine: [3, 1] } } }));
  saved.table = 'joy';
  const restored = restoreRack(JSON.stringify(saved));
  assert.equal(restored.game.table.id, 'duya');
  assert.deepEqual(shape(restored.game), shape(game));
  assert.deepEqual(restored.game.match, game.match);
  assert.deepEqual(restored.wins.local.nine, [3, 1]);
  assert.equal(JSON.parse(saveRack(restored.game)).table, 'duya');
});

test('a saved rack with the legacy camera resumes overhead', () => {
  const game = new Game('eight', TABLES.duya, rackTap);
  const saved = JSON.parse(saveRack(game, { matchup: 'local' }));
  saved.controls.view = 'perspective';

  const restored = restoreRack(JSON.stringify(saved));
  assert.equal(restored.controls.view, 'top');
  assert.equal(restored.matchup, 'local');
  assert.deepEqual(restored.game.match, game.match);
  assert.deepEqual(shape(restored.game), shape(game));
});

test('a saved accepted shot resumes from the backswing and gives the same outcome', () => {
  const game = new Game('eight', TABLES.duya, rackTap);
  assert.ok(game.shoot(0.93, { x: 0.02, y: 0 }, 0.55));
  const raw = saveRack(game);
  game.tick(0.35);
  assert.equal(saveRack(game), null);
  finish(game);

  const restored = restoreRack(raw);
  assert.equal(restored.game.inShot, true);
  finish(restored.game);
  assert.deepEqual(restored.game.match, game.match);
  assert.deepEqual(shape(restored.game), shape(game));
  assert.deepEqual(restored.game.lastReplay.events, game.lastReplay.events);
});

test('an invalid save or unsupported schema leaves a fresh game available', () => {
  const game = new Game('eight', TABLES.duya, rackTap);
  const raw = JSON.parse(saveRack(game));
  assert.equal(restoreRack(JSON.stringify({ ...raw, version: 99 })), null);
  assert.equal(restoreRack(JSON.stringify({ ...raw, balls: raw.balls.slice(1) })), null);
  assert.equal(restoreRack('{garbage'), null);
});
