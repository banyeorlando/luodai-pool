import { Game } from './game.js';
import { normalizeSpin } from './physics.js';
import { MAX_CUE_PITCH } from './scene-geometry.js';
import { REST_GAP } from './shot-motion.js';
import { DEFAULT_TABLE, restoreTableProfile, serializeTableProfile, TABLES } from './table.js';

const VERSION = 1;
const MODES = ['eight', 'nine'];
const MATCHUPS = ['local', 'computer'];
const GROUPS = [null, 'solids', 'stripes'];
const inside = (value, minimum, maximum) => Number.isFinite(value) && value >= minimum && value <= maximum;

function cleanControls(input = {}) {
  const { power, spin, elevation, stance, view, guide, guideMode, level } = input ?? {};
  const mode = ['enhanced', 'classic', 'off'].includes(guideMode) ? guideMode : guide === false ? 'off' : 'enhanced';
  return {
    power: inside(power, 5, 100) ? Math.round(power) : 93,
    spin: normalizeSpin(spin) ?? { x: 0, y: 0 },
    elevation: inside(elevation, 0, 52) ? Math.round(elevation) : 0,
    stance: inside(stance, 0, 1) ? stance : 0,
    view: view === 'top' || view === 'perspective' ? 'top' : 'first',
    guide: mode !== 'off',
    guideMode: mode,
    level: ['casual', 'club', 'pro'].includes(level) ? level : 'pro',
  };
}

function cleanWins(input) {
  return Object.fromEntries(MATCHUPS.map(matchup => [matchup, Object.fromEntries(MODES.map(mode => {
    const saved = input?.[matchup]?.[mode];
    const count = index => Number.isSafeInteger(saved?.[index]) && saved[index] >= 0 ? saved[index] : 0;
    return [mode, [count(0), count(1)]];
  }))]));
}

export function saveRack(game, { matchup = 'local', controls, wins } = {}) {
  const { match, table, angle, stroke } = game;
  const atManualImpact = stroke?.motion && stroke.elapsed === stroke.impactAt && game.physics.shotTime === 0;
  if (game.inShot && (!stroke || (stroke.elapsed !== 0 && !atManualImpact))) return null;
  const pending = game.inShot ? {
    power: stroke.power, spin: stroke.spin, pitch: stroke.pitch,
    ...(stroke.motion ? { motion: stroke.motion } : { charge: (stroke.startGap - REST_GAP) / 0.055 }),
  } : null;
  return JSON.stringify({
    version: VERSION,
    matchup,
    table: table.id,
    profile: serializeTableProfile(table),
    angle,
    match,
    pending,
    controls: cleanControls(controls),
    wins: cleanWins(wins),
    balls: game.physics.balls.map(({ id, x, z, pocketed, offTable, orientation }) => ({
      id, x, z, pocketed, offTable, orientation,
    })),
  });
}

function validMatch(match) {
  return Boolean(match && MODES.includes(match.mode) && [0, 1].includes(match.turn) &&
    [null, 0, 1].includes(match.winner) && typeof match.isBreak === 'boolean' &&
    typeof match.ballInHand === 'boolean' && typeof match.message === 'string' && match.message.length <= 200 &&
    Array.isArray(match.groups) && match.groups.length === 2 && match.groups.every(group => GROUPS.includes(group)));
}

function validRack(balls, table, mode) {
  const count = mode === 'eight' ? 16 : 10;
  if (!Array.isArray(balls) || balls.length !== count || balls[0]?.id !== 0
    || new Set(balls.map(ball => ball?.id)).size !== count) return false;
  return balls.every(ball => ball && Number.isInteger(ball.id) && ball.id >= 0 && ball.id < count &&
    inside(Math.abs(ball.x), 0, table.outerLength / 2 + 0.10) &&
    inside(Math.abs(ball.z), 0, table.outerWidth / 2 + 0.10) &&
    Number.isFinite(ball.x) && Number.isFinite(ball.z) &&
    typeof ball.pocketed === 'boolean' && typeof ball.offTable === 'boolean');
}

export function restoreRack(raw, onImpact = null) {
  try {
    const saved = JSON.parse(raw);
    if (saved?.version !== VERSION || !MATCHUPS.includes(saved.matchup)
      || (!Object.hasOwn(TABLES, saved.table) && saved.table !== 'joy')
      || !Number.isFinite(saved.angle) || !validMatch(saved.match)) return null;
    const { match, balls, pending } = saved;
    const table = restoreTableProfile(DEFAULT_TABLE, saved.profile);
    if (!validRack(balls, table, match.mode)) return null;
    const game = new Game(match.mode, table, undefined, balls);
    Object.assign(game.match, {
      turn: match.turn, winner: match.winner, isBreak: match.isBreak,
      ballInHand: match.ballInHand, groups: [...match.groups], message: match.message,
    });
    game.angle = saved.angle;
    game.physics.onImpact = onImpact;
    for (const [index, savedBall] of balls.entries()) {
      const ball = game.physics.balls[index];
      ball.offTable = savedBall.offTable;
      const { orientation } = savedBall;
      if (Array.isArray(orientation) && orientation.length === 4 && orientation.every(Number.isFinite)
        && Math.abs(Math.hypot(...orientation) - 1) < 0.001) ball.orientation = orientation;
    }
    if (pending) {
      const { power, spin, pitch, charge, motion } = pending;
      if (!inside(power, Number.MIN_VALUE, 1) || !inside(pitch, 0, MAX_CUE_PITCH)) return null;
      const started = motion ? game.strike(power, spin, pitch, motion)
        : inside(charge, -1e-8, 1.00000001) && game.shoot(power, spin, charge, pitch);
      if (!started) return null;
    }
    return { game, matchup: saved.matchup, controls: cleanControls(saved.controls), wins: cleanWins(saved.wins) };
  } catch {
    return null;
  }
}
