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

test('the room host compresses text only when accepted and serves exact bytes after an update', async t => {
  const assets = await mkdtemp(join(tmpdir(), 'luodai-web-'));
  const script = 'const hello = "落袋";\n'.repeat(400);
  await writeFile(join(assets, 'app.js'), script);
  await writeFile(join(assets, 'sample.wav'), script);
  const server = createRoomServer({ assets });
  t.after(async () => {
    server.closeAllConnections();
    server.close();
    await rm(assets, { recursive: true, force: true });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const root = 'http://127.0.0.1:' + server.address().port;
  const get = (encoding, method = 'GET', path = '/app.js') =>
    fetch(root + path, { method, headers: { 'Accept-Encoding': encoding } });
  const packed = await get('br, gzip, deflate');
  assert.equal(packed.headers.get('content-encoding'), 'gzip');
  assert.match(packed.headers.get('vary'), /accept-encoding/i);
  assert.ok(+packed.headers.get('content-length') < Buffer.byteLength(script) / 2);
  assert.equal(await packed.text(), script);
  const head = await get('gzip', 'HEAD');
  assert.equal(head.headers.get('content-length'), packed.headers.get('content-length'));
  assert.equal(await head.text(), '');
  for (const encoding of ['identity', 'br', 'gzip;q=0, *;q=1', 'x-gzip-fake']) {
    const plain = await get(encoding);
    assert.equal(plain.headers.get('content-encoding'), null);
    assert.match(plain.headers.get('vary'), /accept-encoding/i);
    assert.equal(await plain.text(), script);
  }
  await writeFile(join(assets, 'app.js'), script.replaceAll('hello','world'));
  const updated = await get('GZip; q=0.5');
  assert.equal(updated.headers.get('content-encoding'), 'gzip');
  assert.equal(await updated.text(), script.replaceAll('hello','world'));
  const audio = await get('gzip','GET','/sample.wav');
  assert.equal(audio.headers.get('content-type'), 'audio/wav');
  assert.equal(audio.headers.get('content-encoding'), null);
});
