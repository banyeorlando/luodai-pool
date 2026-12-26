import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RoomRegistry } from '../server/rooms.mjs';
import { restoreRack } from '../src/rack-save.js';
import { powerFromCueSpeed } from '../src/physics.js';

const host = 'a'.repeat(32);
const guest = 'b'.repeat(32);
const another = 'c'.repeat(32);
const stroke = { type: 'shoot', id: 'opening', angle: 0, power: 0.05, spin: { x: 0, y: 0 }, charge: 0, pitch: 0 };

test('a private room settles one authoritative shot and reconnects to the same rack', async () => {
  const rooms = new RoomRegistry({ playback: () => 20 });
  assert.throws(() => rooms.create(host, { mode: 'nine', table: 'joy' }), { status: 422 });
  const first = rooms.create(host, { mode: 'nine', table: 'duya' });
  const { code } = first;
  assert.equal(first.seat, 0);
  assert.equal(first.state.players, 1);
  assert.equal(rooms.create(host, { mode: 'nine', table: 'duya' }).code, code);
  assert.throws(() => rooms.command(code, host, { ...stroke, revision: first.state.revision }), { status: 409 });
  const second = rooms.join(code, guest);
  assert.equal(second.seat, 1);
  assert.equal(second.state.players, 2);
  assert.equal(rooms.join(code, guest).seat, 1);
  assert.throws(() => rooms.join(code, another), { status: 409 });
  assert.throws(() => rooms.read(code, another), { status: 403 });
  assert.throws(() => rooms.command(code, guest, { ...stroke, revision: second.state.revision }), { status: 409 });
  assert.throws(() => rooms.command(code, host, { ...stroke, revision: first.state.revision }), { status: 409 });

  const turn = rooms.command(code, host, { ...stroke, revision: second.state.revision });
  assert.equal(turn.moving, true);
  assert.equal(restoreRack(turn.rack).game.inShot, true);
  assert.equal(rooms.command(code, host, { ...stroke, revision: second.state.revision }).revision, turn.revision);
  assert.throws(() => rooms.command(code, host, { ...stroke, id: 'extra', revision: turn.revision }), { status: 409 });
  const settled = await rooms.watch(code, guest, turn.revision);
  assert.equal(settled.moving, false);
  assert.equal(settled.revision, turn.revision + 1);
  const { game } = restoreRack(settled.rack);
  assert.equal(game.match.turn, 1);
  assert.equal(game.match.ballInHand, true);
  assert.equal(rooms.read(code, host).rack, settled.rack);
  assert.equal(rooms.read(code, guest).rack, settled.rack);

  assert.throws(() => rooms.command(code, guest, { type: 'place', id: 'bad', revision: settled.revision, x: 4, z: 0 }), { status: 422 });
  const placed = rooms.command(code, guest, { type: 'place', id: 'free-ball', revision: settled.revision, x: 0, z: 0 });
  assert.equal(restoreRack(placed.rack).game.match.ballInHand, false);
  assert.deepEqual([restoreRack(placed.rack).game.cue.x, restoreRack(placed.rack).game.cue.z], [0, 0]);
  assert.equal(rooms.command(code, guest, { type: 'place', id: 'free-ball', revision: settled.revision, x: 0, z: 0 }).revision, placed.revision);
});

test('room expiry and leaving notify a waiting opponent without giving up an occupied seat to a stranger', async () => {
  let now = 0;
  const rooms = new RoomRegistry({ clock: () => now });
  const first = rooms.create(host, { mode: 'eight', table: 'duya' });
  const joined = rooms.join(first.code, guest);
  now = 31_000;
  const state = rooms.read(first.code, host);
  assert.equal(state.connected[1], false);
  assert.throws(() => rooms.join(first.code, another), { status: 409 });
  assert.equal(rooms.read(first.code, guest).connected[1], true);
  const waiting = rooms.watch(first.code, host, joined.state.revision);
  rooms.leave(first.code, guest);
  await assert.rejects(waiting, { status: 404 });
  assert.throws(() => rooms.read(first.code, host), { status: 404 });
});

test('manual room shots use the same cue-speed conversion as local shots', () => {
  const rooms = new RoomRegistry();
  const created = rooms.create(host, { mode: 'eight', table: 'duya' });
  const joined = rooms.join(created.code, guest);
  const motion = { speed: 1.7, points: [{ time: 0, gap: 0.03 }, { time: 0.14, gap: 0 }] };
  const shot = rooms.command(created.code, host, { ...stroke, revision: joined.state.revision, power: 1, motion });
  assert.equal(restoreRack(shot.rack).game.stroke.power, powerFromCueSpeed(1.7, stroke.spin, true));
  rooms.leave(created.code, host);
});
