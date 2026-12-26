import { gzip } from 'node:zlib';
import { promisify } from 'node:util';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { RoomError, RoomRegistry } from './rooms.mjs';

const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.wav': 'audio/wav', '.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml', '.txt': 'text/plain; charset=utf-8', '.webmanifest': 'application/manifest+json',
};
const MAX_REQUEST = 32_768;

function json(response, status, value) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(value));
}

async function body(request) {
  if (Number(request.headers['content-length']) > MAX_REQUEST) throw new RoomError(413, '请求太大。');
  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > MAX_REQUEST) throw new RoomError(413, '请求太大。');
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new RoomError(422, '请求格式无效。'); }
}

async function roomRequest(request, response, url, rooms) {
  const route = /^\/api\/rooms(?:\/([A-Z2-9]{6})\/(join|state|actions|leave))?$/.exec(url.pathname);
  if (!route) throw new RoomError(404, '找不到联机入口。');
  const [, code, action] = route;
  const token = /^Bearer ([a-f0-9]{32})$/.exec(request.headers.authorization ?? '')?.[1];
  if (!token) throw new RoomError(403, '请重新进入房间。');
  if (request.method === 'POST') {
    if (!code) return json(response, 201, rooms.create(token, (await body(request)) ?? {}));
    if (action === 'join') return json(response, 200, rooms.join(code, token));
    if (action === 'actions') return json(response, 200, rooms.command(code, token, await body(request)));
    if (action === 'leave') {
      rooms.leave(code, token);
      return json(response, 200, { ended: true });
    }
  }
  if (request.method === 'GET' && action === 'state') {
    const after = url.searchParams.has('after') ? Number(url.searchParams.get('after')) : -1;
    if (!Number.isSafeInteger(after) || after < -1) throw new RoomError(422, '同步请求无效。');
    const closed = new AbortController();
    const cancel = () => closed.abort();
    response.once('close', cancel);
    try {
      const state = await rooms.watch(code, token, after, closed.signal);
      if (!response.destroyed) json(response, 200, state);
    } finally {
      response.removeListener('close', cancel);
    }
    return;
  }
  throw new RoomError(405, '请求方式无效。');
}

const compress = promisify(gzip);
const textTypes = new Set(['.html', '.css', '.js', '.svg', '.txt', '.webmanifest']);

function acceptsGzip(header = '') {
  return header.split(',').some(value => {
    const match = /^gzip(?:\s*;\s*q\s*=\s*(0(?:\.\d{0,3})?|1(?:\.0{0,3})?))?$/i.exec(value.trim());
    return match && (match[1] === undefined || Number(match[1]) > 0);
  });
}

export function createRoomServer({ assets, rooms = new RoomRegistry() }) {
  const root = resolve(assets);
  const packed = new Map();
  return createServer({ requestTimeout: 18_000, headersTimeout: 12_000 }, async (request, response) => {
    try {
      const url = new URL(request.url, 'http://127.0.0.1');
      if (url.pathname.startsWith('/api/')) {
        await roomRequest(request, response, url, rooms);
        return;
      }
      if (request.method !== 'GET' && request.method !== 'HEAD') throw new RoomError(405, '请求方式无效。');
      const path = resolve(root, '.' + decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname));
      if (!path.startsWith(root + sep)) throw new RoomError(404, '找不到资源。');
      let bytes = await readFile(path);
      if (bytes.length >= 1024 && textTypes.has(extname(path))) {
        response.setHeader('Vary', 'Accept-Encoding');
        if (acceptsGzip(request.headers['accept-encoding'])) {
          // Cache only public static content. Re-read before reuse across a local rebuild.
          let entry = packed.get(path);
          if (!entry?.source.equals(bytes)) {
            entry = { source: bytes, encoded: compress(bytes) };
            if (packed.size >= 32) packed.delete(packed.keys().next().value);
            packed.set(path, entry);
          }
          bytes = await entry.encoded;
          response.setHeader('Content-Encoding', 'gzip');
        }
      }
      response.writeHead(200, {
        'Content-Type': types[extname(path)] ?? 'application/octet-stream', 'Content-Length': bytes.length,
        'Cache-Control': url.pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
      });
      response.end(request.method === 'HEAD' ? undefined : bytes);
    } catch (error) {
      if (response.destroyed || response.headersSent) return;
      if (error instanceof RoomError) return json(response, error.status, { message: error.message });
      if (error.code === 'ENOENT' || error.code === 'EISDIR' || error instanceof URIError)
        return json(response, 404, { message: '找不到资源。' });
      console.error('Room request failed', error);
      json(response, 500, { message: '房间服务暂时无法处理。' });
    }
  });
}
