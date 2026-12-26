import { Game } from './game.js';
import { Physics } from './physics.js';

const spots = (...balls) => balls.map(([id, x, z]) => ({ id, x, z }));
const upright = Math.PI / 2;
const jumpAngle = Math.atan2(0.77285, -0.25);
const jumpElevation = 41 * Math.PI / 180;
const pocketAngle = 53 * Math.PI / 180;

function pocketDrillBalls(table) {
  const corner = table.pockets[5];
  const dx = Math.cos(pocketAngle);
  const dz = Math.sin(pocketAngle);
  const mouthDifference = table.cornerMouth - 0.085;
  const offset = 0.0295 + mouthDifference * 0.75;
  const x = corner.x - dx * 0.20 - dz * offset;
  const z = corner.z - dz * 0.20 + dx * offset;
  return spots([0, x - dx * 0.16, z - dz * 0.16], [1, x, z]);
}

export const DRILLS = [
  {
    id: 'stop', title: '定杆进袋', mode: 'eight', order: [1], pocket: 4,
    goal: '打进 1 号球，让白球停在碰球点附近的圈里。',
    tip: '从 31% 力度试起。把击点稍微下移，再看白球是跟进还是停住。',
    balls: spots([0, 0, 0.19], [1, 0, 0.45]),
    zone: { x: 0, z: 0.393, radius: 0.075 },
    start: { angle: upright, power: 0.31 },
    demo: { angle: upright, power: 0.31, spin: -0.56 },
  },
  {
    id: 'draw', title: '低杆回拉', mode: 'eight', order: [1], pocket: 4,
    goal: '打进 1 号球，再把白球拉回身后的目标圈。',
    tip: '先用约 43% 力度，击点向下移。回拉太短就加一点力或再下移一点。',
    balls: spots([0, 0, 0.225], [1, 0, 0.447]),
    zone: { x: 0, z: 0.065, radius: 0.105 },
    start: { angle: upright, power: 0.43 },
    demo: { angle: upright, power: 0.43, spin: -0.70 },
  },
  {
    id: 'pocket', title: '袋口控力', mode: 'eight', order: [1], pocket: 5,
    goal: '控制力度，把 1 号球打进右下角袋。',
    tip: '默认球台上，保持瞄准方向，分别用 31% 和 85% 力度打同一杆。用慢放看球碰到袋角后的变化。',
    balls: pocketDrillBalls,
    start: { angle: pocketAngle, power: 0.31 },
    demo: { angle: pocketAngle, power: 0.31 },
  },
  {
    id: 'bank', title: '一库翻袋', mode: 'nine', order: [1], pocket: 1, bank: true,
    goal: '让 1 号球先碰库，再进远侧中袋。',
    tip: '用俯视观察碰库到远侧中袋的路线。保持中杆，从 53% 力度试起，微调方向。',
    balls: spots([0, 0.99, -0.39], [1, 0.53, 0.13], [4, 0.1007, 0.535], [9, 0.92, 0.16]),
    start: { angle: 2.347, power: 0.53 },
    demo: { angle: 2.3316402813830974, power: 0.53 },
  },
  {
    id: 'jump', title: '跳球解球', mode: 'nine', order: [1], pocket: 4, obstacle: 4,
    goal: '让白球从 4 号球上方越过，再打进 1 号球。',
    tip: '展开「架杆」。从约 41°、66% 力度和中杆试起，通过辅助线查看第一碰。',
    balls: spots([0, 0.25, -0.38], [1, 0, 0.45], [4, 0.155, -0.086317]),
    start: { angle: jumpAngle, power: 0.66 },
    demo: { angle: jumpAngle, power: 0.66, elevation: jumpElevation },
  },
  {
    id: 'position', title: '连续走位', mode: 'nine', order: [4, 5, 6, 9],
    goal: '依次打进 4、5、6、9 号球。每杆只进当前目标球，连续清台。',
    tip: '瞄准这一杆之前，先看下一颗球的位置，再选让白球停在合适位置的力度和击点。',
    balls: spots([0, 0.16647066404111677, 0.04414160849992188],
      [4, 0.0323, 0.4272], [5, -0.9738, 0.4032], [6, 0.1205, 0.5226], [9, -0.0706, -0.5766]),
    start: { power: 0.3 },
  },
  {
    id: 'break', title: '开球散球', mode: 'eight', order: [1],
    goal: '合法开球，把球堆打散并留住白球。',
    tip: '点「重打上一杆」会摆回原球堆和出杆位置。换个摆球位置或力度，可以对比散球效果。',
    start: { power: 0.93 },
    demo: { angle: 0, power: 0.93 },
  },
];

const freeDrill = {
  id: 'free', title: '自由摆球', mode: 'eight', order: [], start: { power: 0.40 },
  balls: spots([0, -0.5, 0.05], [1, 0.35, -0.12]),
  goal: '按自己的球形试打，停稳后可以重打这一杆。',
};
const byDrill = new Map([...DRILLS, freeDrill].map(drill => [drill.id, drill]));

function readFreeLayout(raw, table) {
  try {
    const balls = JSON.parse(raw);
    if (!Array.isArray(balls) || balls.length < 1 || balls.length > 16 || balls[0]?.id !== 0 ||
      new Set(balls.map(ball => ball.id)).size !== balls.length ||
      !balls.every(({ id, x, z }) => Number.isInteger(id) && id >= 0 && id <= 15 && Number.isFinite(x) && Number.isFinite(z))) return null;
    const layout = balls.map(({ id, x, z }) => ({ id, x, z }));
    const physics = new Physics(layout, table);
    return layout.every(({ id, x, z }) => physics.canPlace(id, x, z)) ? layout : null;
  } catch {
    return null;
  }
}

export function readPracticeProgress(raw) {
  try {
    const value = JSON.parse(raw);
    return Object.fromEntries(DRILLS.filter(({ id }) => value?.[id] === true).map(({ id }) => [id, true]));
  } catch {
    return {};
  }
}

export class PracticeSession {
  #lastShot;
  #beforeShot;

  constructor(id, table, seed = Math.random() * 2 ** 32 >>> 0, savedLayout = null) {
    this.drill = byDrill.get(id);
    this.table = table;
    this.editing = id === 'free';
    this.layout = this.editing ? readFreeLayout(savedLayout, table) ?? freeDrill.balls : null;
    this.restart(seed);
  }

  get target() {
    return this.drill.order[this.progress] ?? null;
  }

  get finished() {
    return this.result !== 'ready';
  }

  restart(seed = this.seed) {
    this.seed = seed;
    let state = seed;
    const random = () => ((state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0) / 2 ** 32);
    const { mode, balls, start } = this.drill;
    const layout = this.layout ?? (typeof balls === 'function' ? balls(this.table) : balls);
    this.game = new Game(mode, this.table, random, layout);
    if (start.angle !== undefined) this.game.angle = start.angle;
    this.progress = 0;
    this.result = 'ready';
    this.feedback = '';
    this.#lastShot = null;
    this.#beforeShot = null;
  }

  placeBall(id, point) {
    if (!this.editing || !Number.isInteger(id) || id < 0 || id > 15 || !point ||
      !this.game.physics.canPlace(id, point.x, point.z)) return false;
    const edited = { id, x: point.x, z: point.z };
    this.layout = [...this.layout.filter(ball => ball.id !== id), edited].sort((a, b) => a.id - b.id);
    this.restart();
    return true;
  }

  removeBall(id) {
    if (!this.editing || id === 0 || !this.layout.some(ball => ball.id === id)) return false;
    this.layout = this.layout.filter(ball => ball.id !== id);
    this.restart();
    return true;
  }

  startFreeShot() {
    if (!this.editing || this.layout.length < 2) return false;
    this.editing = false;
    return true;
  }

  editLayout() {
    if (!this.layout || this.game.inShot) return;
    this.editing = true;
    this.restart();
  }

  rememberStroke(elevation) {
    if (!this.game.stroke) return;
    this.#beforeShot = {
      match: structuredClone(this.game.match), progress: this.progress, elevation,
    };
  }

  get canRetryShot() {
    return Boolean(this.#beforeShot && this.game.lastReplay && !this.game.inShot);
  }

  retryShot() {
    if (!this.canRetryShot) return null;
    const { frames, stroke } = this.game.lastReplay;
    const { match, progress, elevation } = this.#beforeShot;
    const balls = frames[0].balls;
    this.game = new Game(match.mode, this.table, undefined, balls);
    for (const [index, ball] of balls.entries()) {
      Object.assign(this.game.physics.balls[index], { orientation: [...ball.orientation], offTable: ball.offTable });
    }
    Object.assign(this.game.match, match);
    this.game.angle = stroke.angle;
    this.progress = progress;
    this.result = 'ready';
    this.feedback = '';
    this.#lastShot = this.#beforeShot = null;
    return { angle: stroke.angle, power: stroke.power, spin: stroke.spin, elevation };
  }

  recordShot() {
    const shot = this.game.lastReplay;
    if (!shot || this.finished || shot === this.#lastShot) return;
    this.#lastShot = shot;
    const { events } = shot;
    const { drill, game } = this;
    if (this.layout) {
      this.result = 'review';
      const potted = events.pocketed.filter(id => id !== 0);
      const outside = events.offTable.filter(id => id !== 0);
      this.feedback = potted.length ? potted.map(id => id + ' 号球').join('、') + '落袋。' : '';
      if (outside.length) this.feedback += outside.map(id => id + ' 号球').join('、') + '飞出台面。';
      if (!this.feedback) this.feedback = '目标球留在台上。';
      if (events.pocketed.includes(0)) this.feedback += '白球落袋。';
      else if (events.offTable.includes(0)) this.feedback += '白球飞出台面。';
      return;
    }
    let flaw = '';
    let detail = '';
    if (game.match.ballInHand || game.match.winner === 1) {
      flaw = game.match.message.split(' · ')[0] + '。';
    } else if (events.firstHit !== this.target) {
      flaw = events.firstHit === null ? '这一杆没有碰到目标球。' : `这一杆先碰了 ${events.firstHit} 号球。`;
    } else if (drill.id === 'break') {
      const pots = events.pocketed.filter(id => id !== 0).length;
      detail = `${events.breakLineBalls.length} 颗目标球越过开球线，${events.railBalls.length} 颗碰库，${pots} 颗进袋。白球留在台面上。`;
    } else if (!events.pocketed.includes(this.target)) {
      flaw = `${this.target} 号球这一杆没有进袋。`;
      if (drill.id === 'pocket') {
        const pocket = this.table.pockets[drill.pocket];
        const nearJaw = shot.impacts.filter(({ kind, x, z }) =>
          kind === 'rail' && Math.hypot(x - pocket.x, z - pocket.z) < 0.12);
        if (nearJaw.length >= 2) flaw = '1 号球撞到袋角后弹了回来。重练时试着减一点力。';
      }
    } else if (drill.pocket !== undefined && events.pocketByBall[this.target] !== drill.pocket) {
      flaw = '目标球落进了别的袋口。';
    } else if (drill.bank && !events.railBalls.includes(this.target)) {
      flaw = '目标球在入袋前还需要碰库。';
    } else if (drill.obstacle !== undefined && !events.jumpOvers.includes(drill.obstacle)) {
      flaw = '白球需要从挡球上方跃过去。';
    } else if (drill.order.length > 1 && events.pocketed.length !== 1) {
      flaw = '这项练习要求每杆只进当前目标球。';
    } else if (drill.zone) {
      const { x, z, radius } = drill.zone;
      const distance = Math.hypot(game.cue.x - x, game.cue.z - z);
      detail = `白球距圈心 ${(distance * 100).toFixed(1)} cm，目标圈半径 ${(radius * 100).toFixed(1)} cm。`;
      if (distance > radius) {
        const along = (game.cue.x - x) * Math.cos(shot.angle) + (game.cue.z - z) * Math.sin(shot.angle);
        const correction = along > radius ? '白球走过了，试着把击点下移。'
          : along < -radius ? '白球回拉过多，试着把击点上移。' : '白球偏在圈侧，试着微调瞄准方向。';
        flaw = detail + correction;
      }
    }
    if (flaw) {
      this.result = 'retry';
      this.feedback = flaw;
      return;
    }
    this.progress++;
    if (this.target !== null) {
      this.feedback = `白球停稳了，接下来打 ${this.target} 号球。`;
      return;
    }
    this.result = 'passed';
    this.feedback = detail || (drill.obstacle !== undefined
      ? `白球最高离台 ${(shot.metrics.apex * 100).toFixed(1)} cm，越过挡球并打进目标球。`
      : drill.order.length > 1 ? '保持球权，连续四杆清台。'
        : drill.bank ? '目标球碰库后入袋。' : '目标球落进了指定袋口。');
  }
}
