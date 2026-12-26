import { soundFalloff } from './sound-space.js';

// Each family has five 125 ms recordings ordered from softest to hardest.
const TAKE_SECONDS = 0.125;
const RECORDED = {
  cue:  { first: 0,  gain: 0.62, softHz: 2600, hardHz: 11500 },
  ball: { first: 5,  gain: 0.78, softHz: 4300, hardHz: 14000 },
  rack: { first: 10, gain: 0.85, softHz: 3200, hardHz: 14500 },
};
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

export class ImpactAudio {
  #enabled = true;
  #context;
  #bus;
  #master;
  #buffers = new Map();
  #recording;
  #loading = false;
  #active = 0;
  #start = -Infinity;
  #variants = { cue: 0, ball: 0, rack: 0, rail: 0, land: 0, pocket: 0 };
  #ballGroup = null;
  #rollBuffer;
  #rolling;

  constructor() {
    if (globalThis.OfflineAudioContext) {
      try {
        this.#loadRecordings(new OfflineAudioContext(1, 1, 32_000));
      } catch {
        // The output context can also decode the clips after the first gesture.
      }
    }
  }

  async #loadRecordings(context) {
    if (this.#loading || this.#recording) return;
    this.#loading = true;
    try {
      const response = await fetch(SAMPLE_URL);
      if (!response.ok) return;
      const bank = await context.decodeAudioData(await response.arrayBuffer());
      if (bank.duration >= 15 * TAKE_SECONDS - 0.0001) this.#recording = bank;
    } catch {
      // Keep the procedural impacts available and retry on the next user gesture.
    } finally {
      this.#loading = false;
    }
  }

  get enabled() {
    return this.#enabled;
  }

  set enabled(value) {
    this.#enabled = Boolean(value);
    if (!this.#enabled) this.#flushBalls();
    if (this.#master) this.#master.gain.setTargetAtTime(this.#enabled ? 1 : 0, this.#context.currentTime, 0.013);
  }

  unlock() {
    if (!this.enabled || !globalThis.AudioContext) return;
    try {
      if (!this.#context) {
        const context = new AudioContext();
        const bus = context.createDynamicsCompressor();
        bus.threshold.value = -10;
        bus.knee.value = 8;
        bus.ratio.value = 3;
        bus.attack.value = 0.003;
        bus.release.value = 0.075;
        const master = context.createGain();
        master.gain.value = 1;
        bus.connect(master).connect(context.destination);
        for (const kind of Object.keys(VOICES)) {
          const variants = Array.from({ length: 3 }, (_, index) => {
            const samples = impactSamples(kind, context.sampleRate, index);
            const buffer = context.createBuffer(1, samples.length, context.sampleRate);
            buffer.copyToChannel(samples, 0);
            return buffer;
          });
          this.#buffers.set(kind, variants);
        }
        const cloth = rollingSamples(context.sampleRate);
        const rollBuffer = context.createBuffer(1, cloth.length, context.sampleRate);
        rollBuffer.copyToChannel(cloth, 0);
        this.#rollBuffer = rollBuffer;
        this.#bus = bus;
        this.#master = master;
        this.#context = context;
      }
      this.#loadRecordings(this.#context);
      if (this.#context.state !== 'running') this.#context.resume().catch(() => {});
    } catch {
      // Browsers can block audio until there is a user gesture.
    }
  }

  play(kind, strength, pan, shotTime, distance = 0, rate = 1) {
    const context = this.#context;
    if (!this.enabled || context?.state !== 'running' || strength < 0.022) return;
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
    // Hold the first click until just before playback so the next physics frame can join it.
    const timer = setTimeout(() => this.#flushBalls(), Math.max(0, (at - now - 0.004) * 1000));
    this.#ballGroup = { time: shotTime, at, pan, distance, rate, energy: strength ** 2, count: 1, timer };
  }

  #flushBalls() {
    const group = this.#ballGroup;
    if (!group) return;
    this.#ballGroup = null;
    clearTimeout(group.timer);
    if (!this.enabled || this.#context.state !== 'running') return;
    const kind = group.count >= 3 ? 'rack' : 'ball';
    this.#playVoice(kind, Math.min(1, Math.sqrt(group.energy)), group.pan, group.at, group.distance, group.rate);
  }

  #playVoice(kind, strength, pan, at, distance, rate) {
    if (this.#active >= 24) return;
    const context = this.#context;
    const family = RECORDED[kind];
    const variant = this.#variants[kind]++;
    const source = context.createBufferSource();
    const gain = context.createGain();
    const filter = context.createBiquadFilter();
    filter.type = 'lowpass';
    const cutoff = family ? family.softHz + (family.hardHz - family.softHz) * strength
      : kind === 'rail' ? 1050 + 2300 * strength : 13000;
    filter.frequency.value = Math.min(context.sampleRate * 0.48, cutoff / (1 + 0.24 * distance));
    filter.Q.value = 0.46;
    const recorded = family && this.#recording;
    source.buffer = recorded || this.#buffers.get(kind === 'rack' ? 'ball' : kind)[variant % 3];
    source.playbackRate.value = 0.82 + 0.18 * rate;
    gain.gain.value = (family?.gain ?? 0.35) * strength ** 0.78 * soundFalloff(distance);
    source.connect(filter).connect(gain);
    if (context.createStereoPanner) {
      const panner = context.createStereoPanner();
      panner.pan.value = pan;
      gain.connect(panner).connect(this.#bus);
    } else {
      gain.connect(this.#bus);
    }
    this.#active++;
    source.onended = () => { this.#active--; };
    if (recorded) {
      const take = Math.min(3, Math.floor(strength * 4)) + variant % 2;
      source.start(at, (family.first + take) * TAKE_SECONDS, TAKE_SECONDS);
    } else {
      source.start(at);
    }
  }

  setRolling({ gain, pan, cutoff }) {
    const context = this.#context;
    if (!context || context.state !== 'running') return;
    const now = context.currentTime;
    if (!this.enabled || gain <= 0) {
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
      source.buffer = this.#rollBuffer;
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
      source.start();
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

