import { fileURLToPath } from 'node:url';
import { createRoomServer } from './http.mjs';

const host = process.env.LUODAI_HOST || '127.0.0.1';
const port = Number(process.env.LUODAI_PORT || 4186);
const assets = fileURLToPath(new URL('../dist/', import.meta.url));
createRoomServer({ assets }).listen(port, host, () => process.stdout.write(`落袋联机 http://${host}:${port}/\n`));
