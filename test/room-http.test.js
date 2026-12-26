import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createRoomServer } from '../server/http.mjs';
import { RoomRegistry } from '../server/rooms.mjs';
import { restoreRack } from '../src/rack-save.js';

test('the room HTTP transport delivers an ordered turn to the other player', async t => {
  const assets = await mkdtemp(join(tmpdir(), 'luodai-room-'));
  await writeFile(join(assets, 'index.html'), '可联机的球台');
  const server = createRoomServer({ assets, rooms: new RoomRegistry({ playback: () => 80 }) });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    server.close();
    await rm(assets, { recursive: true, force: true });
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const first = 'f'.repeat(32);
  const other = 'e'.repeat(32);
  const send = (path, token, data) => fetch(origin + '/api/rooms' + path, {
    method: data ? 'POST' : 'GET', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: data ? JSON.stringify(data) : undefined,
  });
  assert.equal(await (await fetch(origin + '/?room=X6PFZ3')).text(), '可联机的球台');
  const created = await send('', first, { mode: 'eight', table: 'duya' });
  assert.equal(created.status, 201);
  const { code } = await created.json();
  const joined = await (await send(`/${code}/join`, other, {})).json();
  const watching = send(`/${code}/state?after=${joined.state.revision}`, other);
  const played = await (await send(`/${code}/actions`, first, {
    id: 'warm-up', revision: joined.state.revision, type: 'shoot', angle: 0, power: 0.05, pitch: 0, charge: 0, spin: 0,
  })).json();
  const event = await watching;
  assert.equal(event.headers.get('cache-control'), 'no-store');
  const packet = await event.json();
  assert.ok(packet.revision >= played.revision);
  const result = await (await send(`/${code}/state?after=${played.revision}`, other)).json();
  assert.equal(result.moving, false);
  assert.equal(restoreRack(result.rack).game.match.turn, 1);
  assert.equal((await send(`/${code}/state`, 'd'.repeat(32))).status, 403);
});

test('the room server serves the same SVG controls as local play', async t => {
  const assets = await mkdtemp(join(tmpdir(), 'luodai-icons-'));
  await writeFile(join(assets, 'play.svg'), '<svg/>');
  const server = createRoomServer({ assets });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    server.close();
    await rm(assets, { recursive: true, force: true });
  });
  const response = await fetch(`http://127.0.0.1:${server.address().port}/play.svg`);
  assert.equal(response.headers.get('content-type'), 'image/svg+xml');
});
