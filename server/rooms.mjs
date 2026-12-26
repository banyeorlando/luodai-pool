import { randomInt } from 'node:crypto';
import { Game } from '../src/game.js';
import { normalizeManualMotion } from '../src/manual-stroke.js';
import { normalizeSpin, powerFromCueSpeed } from '../src/physics.js';
import { restoreRack, saveRack } from '../src/rack-save.js';
import { MAX_CUE_PITCH } from '../src/scene-geometry.js';
import { restoreTableProfile, TABLES } from '../src/table.js';

const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const ROOM_IDLE_MS = 60 * 60 * 1000;
const PRESENT_MS = 30_000;
const POLL_MS = 10_000;
const validToken = token => typeof token === 'string' && /^[a-f0-9]{32}$/.test(token);

export class RoomError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function runStroke(game, command) {
  const { angle, power, pitch, charge } = command;
  const spin = normalizeSpin(command.spin);
  const manual = command.motion === undefined ? null : normalizeManualMotion(command.motion);
  if (!Number.isFinite(angle) || !Number.isFinite(power) || power <= 0 || power > 1 || !spin ||
    !Number.isFinite(pitch) || pitch < 0 || pitch > MAX_CUE_PITCH ||
    !Number.isFinite(charge) || charge < 0 || charge > 1 || (command.motion !== undefined && !manual)) {
    throw new RoomError(422, '击球参数无效。');
  }
  game.angle = Math.atan2(Math.sin(angle), Math.cos(angle));
  const applied = manual ? game.strike(powerFromCueSpeed(manual.speed, spin, game.match.isBreak), spin, pitch, manual)
    : game.shoot(power, spin, charge, pitch);
  if (!applied) throw new RoomError(409, '摆好白球后可以出杆。');
  const checkpoint = saveRack(game);
  for (let i = 0; i < 80 && game.inShot; i++) game.tick(0.25);
  if (game.inShot || !checkpoint) throw new RoomError(422, '这一杆未能完成结算。');
  const seconds = game.lastReplay.duration - (manual ? game.lastReplay.impactAt : 0);
  return { checkpoint, seconds };
}

export class RoomRegistry {
  #rooms = new Map();
  #clock;
  #playback;

  constructor({ clock = Date.now, playback = seconds => Math.ceil(seconds * 1000) } = {}) {
    this.#clock = clock;
    this.#playback = playback;
  }

  create(token, { mode, table, profile } = {}) {
    this.#sweep();
    this.#verifyToken(token);
    if (!['eight', 'nine'].includes(mode) || !Object.hasOwn(TABLES, table)) throw new RoomError(422, '请选择有效的玩法和球台。');
    const existing = [...this.#rooms.values()].find(room => room.tokens[0] === token);
    if (existing) return { code: existing.code, seat: 0, state: this.read(existing.code, token) };
    if (this.#rooms.size >= 64) throw new RoomError(503, '联机房间已满，请稍后再试。');
    let code;
    do {
      code = Array.from({ length: 6 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
    } while (this.#rooms.has(code));
    const model = typeof profile === 'string' ? restoreTableProfile(TABLES[table], profile) : TABLES[table];
    const rack = saveRack(new Game(mode, model, Math.random));
    const now = this.#clock();
    const room = {
      code, revision: 0, round: 1, mode, model, rack, moving: false, began: 0, wins: [0, 0],
      tokens: [token, null], seen: [now, null], touched: now, listeners: new Set(), receipts: [null, null], timer: null,
    };
    this.#rooms.set(code, room);
    return { code, seat: 0, state: this.#snapshot(room) };
  }

  join(code, token) {
    const room = this.#lookup(code);
    this.#verifyToken(token);
    let seat = room.tokens.indexOf(token);
    if (seat < 0) {
      if (room.tokens[1]) throw new RoomError(409, '这个房间已有两位玩家。');
      seat = 1;
      room.tokens[seat] = token;
      this.#touch(room, seat);
      this.#changed(room);
    } else this.#touch(room, seat);
    return { code, seat, state: this.#snapshot(room) };
  }

  read(code, token) {
    const { room } = this.#access(code, token);
    return this.#snapshot(room);
  }

  watch(code, token, after, signal) {
    const { room } = this.#access(code, token);
    if (room.revision !== after) return Promise.resolve(this.#snapshot(room));
    if (signal?.aborted) return Promise.reject(signal.reason);
    return new Promise((resolve, reject) => {
      const finish = error => {
        clearTimeout(timer);
        room.listeners.delete(finish);
        signal?.removeEventListener('abort', abort);
        if (error) reject(error);
        else resolve(this.#snapshot(room));
      };
      const abort = () => finish(signal.reason);
      const timer = setTimeout(finish, POLL_MS);
      room.listeners.add(finish);
      signal?.addEventListener('abort', abort, { once: true });
    });
  }

  command(code, token, command) {
    const { room, seat } = this.#access(code, token);
    if (!command || typeof command.id !== 'string' || !/^[\w-]{1,60}$/.test(command.id) ||
      !Number.isSafeInteger(command.revision)) throw new RoomError(422, '请求参数无效。');
    const receipt = room.receipts[seat];
    const fingerprint = JSON.stringify(command);
    if (receipt?.id === command.id) {
      if (receipt.fingerprint !== fingerprint) throw new RoomError(409, '这条操作编号已经使用。');
      return this.#snapshot(room);
    }
    if (room.revision !== command.revision) throw new RoomError(409, '球局刚有变化，请同步后再操作。');
    if (!room.tokens[1] || room.moving) throw new RoomError(409, '请等对手加入或球停稳。');
    const { game } = restoreRack(room.rack);
    if (command.type === 'rematch') {
      if (game.match.winner === null) throw new RoomError(409, '本局结束后可以再来一局。');
      const next = new Game(room.mode, room.model, Math.random);
      room.round++;
      next.match.turn = (room.round - 1) % 2;
      room.rack = saveRack(next);
    } else {
      if (game.match.turn !== seat || game.match.winner !== null) throw new RoomError(409, '请等到你的回合。');
      if (command.type === 'shoot') {
        const { checkpoint, seconds } = runStroke(game, command);
        const result = saveRack(game);
        room.rack = checkpoint;
        room.moving = true;
        room.began = this.#clock();
        room.timer = setTimeout(() => {
          room.rack = result;
          room.moving = false;
          room.timer = null;
          if (game.match.winner !== null) room.wins[game.match.winner]++;
          this.#changed(room);
        }, this.#playback(seconds));
      } else if (command.type === 'place' || command.type === 'place-break') {
        const point = { x: command.x, z: command.z };
        const placed = command.type === 'place-break' ? game.placeBreakCue(point) : game.placeCue(point);
        if (!placed) throw new RoomError(422, '白球无法摆在这里。');
        room.rack = saveRack(game);
      } else throw new RoomError(422, '未知的球局操作。');
    }
    room.receipts[seat] = { id: command.id, fingerprint };
    this.#changed(room);
    return this.#snapshot(room);
  }

  leave(code, token) {
    const { room } = this.#access(code, token);
    this.#remove(room);
  }

  #verifyToken(token) {
    if (!validToken(token)) throw new RoomError(403, '请重新进入房间。');
  }

  #lookup(code) {
    this.#sweep();
    const room = this.#rooms.get(code);
    if (!room) throw new RoomError(404, '房间不存在或已经结束。');
    return room;
  }

  #access(code, token) {
    this.#verifyToken(token);
    const room = this.#lookup(code);
    const seat = room.tokens.indexOf(token);
    if (seat < 0) throw new RoomError(403, '请重新进入房间。');
    this.#touch(room, seat);
    return { room, seat };
  }

  #touch(room, seat) {
    room.touched = room.seen[seat] = this.#clock();
  }

  #snapshot({ rack, revision, round, moving, began, wins, seen, tokens }) {
    const now = this.#clock();
    return { rack, revision, round, moving, age: moving ? Math.max(0, now - began) : 0,
      players: tokens.filter(Boolean).length, connected: seen.map(time => time !== null && now - time < PRESENT_MS), wins: [...wins] };
  }

  #changed(room) {
    room.revision++;
    for (const listener of room.listeners) listener();
  }

  #remove(room) {
    clearTimeout(room.timer);
    this.#rooms.delete(room.code);
    for (const listener of room.listeners) listener(new RoomError(404, '房间已结束。'));
  }

  #sweep() {
    const now = this.#clock();
    for (const room of this.#rooms.values()) if (now - room.touched >= ROOM_IDLE_MS) this.#remove(room);
  }
}
