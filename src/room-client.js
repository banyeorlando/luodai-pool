const ROOM_KEY = 'luodai.room.v1';
const validCode = code => typeof code === 'string' && /^[A-Z2-9]{6}$/.test(code);
const validToken = token => typeof token === 'string' && /^[a-f0-9]{32}$/.test(token);

export function normalizeRoomCode(value) {
  const code = value?.trim().toUpperCase();
  return validCode(code) ? code : null;
}

export function roomToken() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
}

export function roomSeat() {
  try {
    const seat = JSON.parse(sessionStorage.getItem(ROOM_KEY));
    return seat && validCode(seat.code) && validToken(seat.token) && [0, 1].includes(seat.seat) ? seat : null;
  } catch { return null; }
}

export function rememberRoomSeat(seat) {
  try {
    if (seat) sessionStorage.setItem(ROOM_KEY, JSON.stringify(seat));
    else sessionStorage.removeItem(ROOM_KEY);
  } catch { /* The room remains usable in this window. */ }
}

class RoomRequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function roomRequest(path, token, { payload, signal } = {}) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) abort();
  else signal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, 15_000);
  try {
    const url = new URL('api/rooms' + path, document.baseURI);
    const options = { headers: { Authorization: 'Bearer ' + token }, signal: controller.signal, cache: 'no-store' };
    if (payload !== undefined) {
      options.method = 'POST';
      options.headers['Content-Type'] = 'application/json';
      options.body = JSON.stringify(payload);
    }
    const response = await fetch(url, options);
    const result = await response.json().catch(() => null);
    if (!response.ok || !result) throw new RoomRequestError(response.status, result?.message ?? '联机服务暂不可用。');
    return result;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}

export async function enterRoom({ code, token, settings, signal }) {
  const result = await roomRequest(code ? `/${code}/join` : '', token, { payload: code ? {} : settings, signal });
  return { code: result.code, seat: result.seat, token, state: result.state };
}

export async function resumeRoom(seat) {
  const state = await roomRequest(`/${seat.code}/state`, seat.token);
  return { ...seat, state };
}

export class RoomConnection {
  #controller = new AbortController();
  #change;
  #token;

  constructor({ code, seat, token, state }, change) {
    this.code = code;
    this.seat = seat;
    this.state = state;
    this.status = 'ready';
    this.pending = false;
    this.error = '';
    this.#token = token;
    this.#change = change;
  }

  async watch() {
    const signal = this.#controller.signal;
    while (!signal.aborted) {
      try {
        const state = await roomRequest(`/${this.code}/state?after=${this.state.revision}`, this.#token, { signal });
        if (signal.aborted) return;
        this.status = 'ready';
        this.#accept(state);
      } catch (error) {
        if (signal.aborted) return;
        if ([403, 404].includes(error.status)) {
          this.status = 'ended';
          this.error = error.message;
          this.#change();
          return;
        }
        this.status = 'retrying';
        this.#change();
        await new Promise(resolve => setTimeout(resolve, 1000));
      }
    }
  }

  #accept(state) {
    if (state.revision >= this.state.revision) this.state = state;
    this.#change();
  }

  async send(command) {
    if (this.pending || this.status !== 'ready') return;
    this.pending = true;
    this.error = '';
    this.#change();
    const signal = this.#controller.signal;
    const payload = { ...command, id: roomToken(), revision: this.state.revision };
    const apply = () => roomRequest(`/${this.code}/actions`, this.#token, { payload, signal });
    try {
      const state = await apply().catch(error => {
        if (error instanceof RoomRequestError || signal.aborted) throw error;
        return apply();
      });
      if (!signal.aborted) this.#accept(state);
    } catch (error) {
      if (!signal.aborted) this.error = error instanceof RoomRequestError ? error.message : '网络连接已中断，正在同步球局。';
    } finally {
      this.pending = false;
      if (!signal.aborted) this.#change();
    }
  }

  close({ leave = false } = {}) {
    this.#controller.abort();
    if (leave && this.status !== 'ended') roomRequest(`/${this.code}/leave`, this.#token, { payload: {} }).catch(() => {});
  }
}
