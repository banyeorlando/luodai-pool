import { soundFalloff } from './sound-space.js';
import { BANK_LENGTH, FAMILIES, FEEDBACK, LOOP_START } from './sound-bank.js';

const SAMPLE_URL = new URL('./assets/table-impacts.wav', import.meta.url);
const AUDIO_LEAD = 0.026;
const VOICES = {
  cue: { duration: 0.060, decay: 155, noise: 0.52, tones: [435, 886, 1_580, 2_740] },
  ball: { duration: 0.039, decay: 390, noise: 0.50, tones: [1_520, 2_750, 4_550, 6_540] },
  rail: { duration: 0.090, decay: 95, noise: 0.62, tones: [146, 231, 493, 850] },
  land: { duration: 0.096, decay: 66, noise: 0.28, tones: [192, 375, 720, 1_324] },
  pocket: { duration: 0.305, decay: 49, noise: 0.46, tones: [103, 182, 290, 441] },
};

export function impactSamples(kind, rate, variant = 0) {
  const { duration, decay, noise, tones } = VOICES[kind];
  const samples = new Float32Array(Math.ceil(rate * duration));
  let seed = 31 + 113 * variant;
  let lowNoise = 0;
  const pitches = tones.map(tone => 2 * Math.PI * tone * (1 + (variant - 1) * 0.025));
  for (let i = 1; i < samples.length; i++) {
    const t = i / rate;
    seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
    const whiteNoise = seed / 2 ** 31 - 1;
    lowNoise += 0.24 * (whiteNoise - lowNoise);
    const click = (kind === 'rail' || kind === 'pocket' ? lowNoise : whiteNoise - 0.38 * lowNoise)
      * noise * Math.exp(-220 * t);
    const ringing = pitches.reduce((sum, pitch, harmonic) =>
      sum + Math.sin(pitch * t) * Math.exp(-(decay + 35 * harmonic) * t) / (1.95 + 0.8 * harmonic), 0);
    const drop = t - 0.064 - 0.004 * variant;
    const pocketThud = kind === 'pocket' && drop > 0
      ? (0.35 * Math.sin(701 * drop) + 0.14 * Math.sin(1159 * drop) + 0.15 * lowNoise)
        * Math.exp(-43 * drop) * Math.min(1, 420 * drop)
      : 0;
    const cabinet = t - 0.161 - 0.005 * variant;
    const cabinetClick = kind === 'pocket' && cabinet > 0
      ? (0.22 * Math.sin(2_070 * cabinet) + 0.125 * Math.sin(694 * cabinet) + 0.09 * lowNoise)
        * Math.exp(-73 * cabinet) * Math.min(1, 680 * cabinet)
      : 0;
    const window = Math.min(1, 2_800 * t, 240 * (duration - t));
    const body = kind === 'rail' ? ringing * 0.52 : ringing;
    samples[i] = Math.tanh((click + body + pocketThud + cabinetClick) * 1.08) * window;
  }
  return samples;
}

export function rollingSamples(rate) {
  const length = Math.round(rate * 1.42);
  const overlap = Math.ceil(rate * 0.032);
  const source = new Float32Array(length + overlap);
  const alpha = 1 - Math.exp(-2 * Math.PI * 940 / rate);
  const slowAlpha = 1 - Math.exp(-2 * Math.PI * 125 / rate);
  let seed = 229;
  let filtered = 0;
  let lows = 0;
  for (let i = 0; i < source.length; i++) {
    seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
    const noise = seed / 2 ** 31 - 1;
    filtered += (noise - filtered) * alpha;
    lows += (filtered - lows) * slowAlpha;
    source[i] = (filtered - 0.84 * lows) * 0.58;
  }
  for (let i = 0; i < overlap; i++) {
    const tail = source[i + length - 1];
    source[i] = tail + (source[i] - tail) * (i / overlap);
  }
  return source.subarray(0, length);
}

const SOUND_KEY = 'luodai.audio.v1';
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const NORMAL_LIMIT = 8;

export function shotFeedback(match, previous, seat = null) {
  if (match.winner !== null) return seat === null || seat === match.winner ? 'win' : 'loss';
  if (match.ballInHand) return 'foul';
  return match.turn !== previous ? 'turn' : null;
}

export class ImpactAudio {
  #enabled = true;
  #volume = 1;
  #context;
  #bus;
  #master;
  #buffers = new Map();
  #recording;
  #loading = false;
  #retryAt = 0;
  #resuming = false;
  #pending;
  #active = new Set();
  #start = -Infinity;
  #lastTap = -Infinity;
  #variants = Object.create(null);
  #ballGroup = null;
  #rolling;

  constructor() {
    try {
      const prefs = JSON.parse(globalThis.localStorage?.getItem(SOUND_KEY) ?? 'null');
      if (typeof prefs?.enabled === 'boolean') this.#enabled = prefs.enabled;
      if (Number.isFinite(prefs?.volume)) this.#volume = clamp(prefs.volume, 0, 1);
    } catch { /* Storage may be blocked. Use in-memory settings. */ }
    // Offline decoding has no output. A muted reload can still unmute instantly.
    if (globalThis.OfflineAudioContext) {
      try {
        this.#loadRecordings(new OfflineAudioContext(1, 1, 24_000));
      } catch { /* Try the output context at the first gesture. */ }
    }
  }

  async #loadRecordings(context) {
    if (this.#loading || this.#recording || performance.now() < this.#retryAt) return;
    this.#loading = true;
    try {
      const response = await fetch(SAMPLE_URL);
      if (!response.ok) return;
      const bank = await context.decodeAudioData(await response.arrayBuffer());
      if (Math.abs(bank.duration - BANK_LENGTH) < 0.001 || Math.abs(bank.duration - 1.875) < 0.001) {
        this.#recording = bank;
      }
    } catch {
      // Keep the procedural impacts available when offline or decoding fails.
    } finally {
      this.#loading = false;
      if (!this.#recording) this.#retryAt = performance.now() + 3000;
    }
  }

  get enabled() { return this.#enabled; }
  set enabled(value) {
    this.#enabled = Boolean(value);
    this.#applySettings();
  }

  get volume() { return this.#volume; }
  set volume(value) {
    if (!Number.isFinite(value)) return;
    this.#volume = clamp(value, 0, 1);
    this.#applySettings();
  }

  get #audible() { return this.#enabled && this.#volume > 0; }

  #applySettings() {
    if (!this.#audible) this.stop();
    if (this.#master) {
      this.#master.gain.setTargetAtTime(this.#enabled ? this.#volume : 0, this.#context.currentTime, 0.012);
    }
    try {
      globalThis.localStorage?.setItem(SOUND_KEY, JSON.stringify({ enabled: this.enabled, volume: this.volume }));
    } catch { /* A quota or storage error must not interrupt play. */ }
  }

  unlock() {
    if (!this.#audible || !globalThis.AudioContext || globalThis.document?.hidden) return;
    try {
      if (!this.#context || this.#context.state === 'closed') {
        this.stop();
        const context = new AudioContext();
        const bus = context.createDynamicsCompressor();
        bus.threshold.value = -13;
        bus.knee.value = 8;
        bus.ratio.value = 5;
        bus.attack.value = 0.002;
        bus.release.value = 0.085;
        const master = context.createGain();
        master.gain.value = this.#volume;
        // Reserve 2.16 dB after compression for correlated transients and
        // resampling. The user's relative volume remains independent.
        const trim = context.createGain();
        trim.gain.value = 0.78;
        bus.connect(trim).connect(master).connect(context.destination);
        this.#bus = bus;
        this.#master = master;
        this.#context = context;
      }
      this.#loadRecordings(this.#context);
      if (this.#context.state !== 'running' && !this.#resuming) {
        this.#resuming = true;
        this.#context.resume().then(() => {
          const pending = this.#pending;
          this.#endResume();
          if (pending && performance.now() < pending.until && this.#context.state === 'running') pending.play();
        }).catch(() => this.#endResume());
      }
    } catch { this.#endResume(); }
  }

  #endResume() {
    this.#resuming = false;
    this.#pending = null;
  }

  // Keep at most one fresh feedback event while a mobile gesture resumes audio.
  #defer(play) {
    if (this.#resuming) this.#pending = { play, until: performance.now() + 250 };
  }

  #fallback(kind, variant = 0) {
    const key = kind + variant;
    if (!this.#buffers.has(key)) {
      const rate = this.#context.sampleRate;
      const samples = kind === 'roll' ? rollingSamples(rate) : impactSamples(kind, rate, variant);
      const buffer = this.#context.createBuffer(1, samples.length, rate);
      buffer.copyToChannel(samples, 0);
      this.#buffers.set(key, buffer);
    }
    return this.#buffers.get(key);
  }

  play(kind, strength, pan, shotTime, distance = 0, rate = 1) {
    const context = this.#context;
    if (!this.#audible || !context || globalThis.document?.hidden || !Object.hasOwn(VOICES, kind) ||
        !Number.isFinite(strength) || strength < 0.022 || !Number.isFinite(pan) ||
        !Number.isFinite(shotTime) || !Number.isFinite(distance) || !Number.isFinite(rate) || rate <= 0) return;
    if (context.state !== 'running') {
      this.#defer(() => this.play(kind, strength, pan, shotTime, distance, rate));
      return;
    }
    pan = clamp(pan, -1, 1);
    strength = Math.min(1, strength);
    distance = Math.max(0, distance);
    const now = context.currentTime;
    if (kind === 'cue' || Math.abs(this.#start + shotTime - now) > 0.09) {
      this.#flushBalls();
      this.#start = now + AUDIO_LEAD - shotTime;
    }
    const at = Math.max(now + 0.002, this.#start + shotTime);
    if (kind !== 'ball') {
      this.#playVoice(kind, strength, pan, at, distance, rate);
      return;
    }

    const group = this.#ballGroup;
    const elapsed = group && (shotTime - group.time) * rate;
    if (group && rate === group.rate && elapsed >= 0 && elapsed <= 0.004 &&
        Math.abs(pan - group.pan) < 0.3 && Math.abs(distance - group.distance) < 0.35) {
      group.energy += strength ** 2;
      group.count++;
      return;
    }
    this.#flushBalls();
    // Hold the click until just before playback so the next physics frame can join it.
    const timer = setTimeout(() => this.#flushBalls(), Math.max(0, (at - now - 0.004) * 1000));
    this.#ballGroup = { time: shotTime, at, pan, distance, rate, energy: strength ** 2, count: 1, timer };
  }

  #flushBalls() {
    const group = this.#ballGroup;
    if (!group) return;
    this.#ballGroup = null;
    clearTimeout(group.timer);
    if (!this.#audible || this.#context.state !== 'running' || globalThis.document?.hidden) return;
    const kind = group.count >= 3 ? 'rack' : 'ball';
    this.#playVoice(kind, Math.min(1, Math.sqrt(group.energy)), group.pan, group.at, group.distance, group.rate);
  }

  feedback(kind) {
    const context = this.#context;
    if (!this.#audible || !context || globalThis.document?.hidden || !Object.hasOwn(FEEDBACK, kind)) return;
    if (context.state !== 'running') {
      this.#defer(() => this.feedback(kind));
      return;
    }
    const now = context.currentTime;
    if (now - this.#lastTap < 0.065) return;
    this.#lastTap = now;
    for (const [delay, speed] of FEEDBACK[kind]) {
      this.#playVoice('tap', kind === 'menu' ? 0.41 : 0.7, 0, now + 0.005 + delay, 0, 1, speed);
    }
  }

  #playVoice(kind, strength, pan, at, distance, rate, speed = 1) {
    // Keep one slot for a drop and the last for a stroke. Priority still
    // shares headroom when several balls enter pockets on the same frame.
    const extra = kind === 'cue' ? 2 : kind === 'pocket' ? 1 : 0;
    if (this.#active.size >= NORMAL_LIMIT + extra) return;
    const context = this.#context;
    const family = FAMILIES[kind];
    const variant = this.#variants[kind] ?? 0;
    this.#variants[kind] = variant + 1;
    const source = context.createBufferSource();
    const gain = context.createGain();
    const filter = context.createBiquadFilter();
    filter.type = 'lowpass';
    const cutoff = family.soft + (family.hard - family.soft) * strength;
    filter.frequency.value = Math.min(context.sampleRate * 0.48, cutoff / (1 + 0.24 * distance));
    filter.Q.value = 0.46;
    const recorded = this.#recording && family.start < this.#recording.duration - 0.001;
    const fallback = kind === 'rack' ? 'ball' : kind === 'tap' ? 'rail' : kind;
    source.buffer = recorded ? this.#recording : this.#fallback(fallback, variant % 3);
    source.playbackRate.value = speed * (0.82 + 0.18 * clamp(rate, 0.1, 3));
    const headroom = 1 / Math.sqrt(1 + 0.55 * this.#active.size);
    gain.gain.value = family.gain * strength ** 0.78 * soundFalloff(distance) * headroom;
    source.connect(filter).connect(gain);
    if (context.createStereoPanner) {
      const panner = context.createStereoPanner();
      panner.pan.value = pan;
      gain.connect(panner).connect(this.#bus);
    } else {
      gain.connect(this.#bus);
    }
    source.onended = () => this.#active.delete(source);
    if (recorded) {
      const take = family.count === 5
        ? Math.min(3, Math.floor(strength * 4)) + variant % 2
        : variant % family.count;
      source.start(at, family.start + take * family.length, family.length);
    } else {
      source.start(at);
    }
    this.#active.add(source);
  }

  // Discard pending groups instead of sounding the last hit after pause or seek.
  stop() {
    this.#pending = null;
    this.#start = this.#lastTap = -Infinity;
    this.#variants = Object.create(null);
    if (this.#ballGroup) clearTimeout(this.#ballGroup.timer);
    this.#ballGroup = null;
    for (const source of this.#active) {
      source.stop();
      source.disconnect();
    }
    this.#active.clear();
    this.stopRolling();
  }

  setRolling({ gain, pan, cutoff }) {
    const context = this.#context;
    if (!context || context.state !== 'running') return;
    if (!Number.isFinite(gain) || !Number.isFinite(pan) || !Number.isFinite(cutoff)) return;
    const now = context.currentTime;
    if (!this.#audible || gain <= 0 || globalThis.document?.hidden) {
      const nodes = this.#rolling;
      if (!nodes) return;
      if (nodes.silence === null) {
        nodes.silence = now;
        nodes.gain.gain.setTargetAtTime(0, now, 0.065);
      } else if (now - nodes.silence > 0.38) {
        this.stopRolling();
      }
      return;
    }
    if (!this.#rolling) {
      const source = context.createBufferSource();
      const hasLoop = this.#recording?.duration > LOOP_START;
      source.buffer = hasLoop ? this.#recording : this.#fallback('roll');
      source.loopStart = hasLoop ? LOOP_START : 0;
      source.loopEnd = source.buffer.duration;
      source.loop = true;
      const filter = context.createBiquadFilter();
      filter.type = 'lowpass';
      filter.Q.value = 0.46;
      const output = context.createGain();
      output.gain.value = 0;
      const panner = context.createStereoPanner?.();
      source.connect(filter).connect(output);
      if (panner) output.connect(panner).connect(this.#bus);
      else output.connect(this.#bus);
      source.start(now, source.loopStart);
      this.#rolling = { source, filter, gain: output, panner, silence: null };
    }
    const nodes = this.#rolling;
    nodes.silence = null;
    nodes.gain.gain.setTargetAtTime(gain, now, 0.047);
    nodes.filter.frequency.setTargetAtTime(cutoff, now, 0.075);
    nodes.panner?.pan.setTargetAtTime(pan, now, 0.055);
  }

  stopRolling() {
    const nodes = this.#rolling;
    if (!nodes) return;
    nodes.source.stop();
    nodes.source.disconnect();
    nodes.filter.disconnect();
    nodes.gain.disconnect();
    nodes.panner?.disconnect();
    this.#rolling = null;
  }
}
