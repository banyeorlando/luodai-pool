// Offsets in seconds in the mono PCM bank. The first 15 slots keep the
// original KVV layout. Never loop into another take on a resampled buffer.
export const LOOP_START = 2.975;
export const BANK_LENGTH = 3.6;
export const FAMILIES = {
  cue:    { start: 0,     length: 0.125, count: 5, gain: 0.64, soft: 2600, hard: 11000 },
  ball:   { start: 0.625, length: 0.125, count: 5, gain: 0.74, soft: 4300, hard: 11800 },
  rack:   { start: 1.25,  length: 0.125, count: 5, gain: 0.64, soft: 3200, hard: 11400 },
  rail:   { start: 1.875, length: 0.100, count: 3, gain: 0.29, soft: 1000, hard:  3300 },
  land:   { start: 2.175, length: 0.085, count: 2, gain: 0.27, soft:  850, hard:  2300 },
  pocket: { start: 2.345, length: 0.250, count: 2, gain: 0.56, soft: 2050, hard:  4800 },
  tap:    { start: 2.845, length: 0.065, count: 2, gain: 0.23, soft: 2400, hard:  6200 },
};

// Short, non-musical wooden taps. Each pair is [delay in seconds, speed].
export const FEEDBACK = {
  menu: [[0, 1.08]],
  turn: [[0, 0.86]],
  foul: [[0, 0.78], [0.09, 0.7]],
  win: [[0, 0.97], [0.115, 1.16]],
  loss: [[0, 0.63]],
};
