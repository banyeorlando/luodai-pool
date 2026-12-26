import { breakLineX, DEFAULT_TABLE } from './table.js';

const EIGHT_RACK = [[1], [10, 3], [5, 8, 13], [11, 2, 6, 12], [4, 14, 7, 15, 9]];
const NINE_RACK = [[1], [3, 4], [5, 9, 6], [7, 8], [2]];

export function rackBalls(mode, table = DEFAULT_TABLE, random) {
  const rows = mode === 'nine' ? NINE_RACK : EIGHT_RACK;
  const diameter = table.radius * 2;
  const ballSpacing = diameter + 0.0002;
  const rowSpacing = ballSpacing * Math.sqrt(3) / 2;
  const footSpot = table.length / 4;
  const rack = [{ id: 0, x: breakLineX(table), z: 0 }, ...rows.flatMap((row, index) => (
    row.map((id, column) => ({
      id,
      x: footSpot + index * rowSpacing,
      z: (column - (row.length - 1) / 2) * ballSpacing,
    }))
  ))];
  if (!random) return rack;

  const center = mode === 'nine' ? 9 : 8;
  const positions = rack.slice(2).filter(ball => ball.id !== center);
  const numbers = positions.map(ball => ball.id);
  for (let i = numbers.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [numbers[i], numbers[j]] = [numbers[j], numbers[i]];
  }
  positions.forEach((ball, index) => { ball.id = numbers[index]; });
  if (mode === 'eight') {
    const left = rack.at(-5);
    const right = rack.at(-1);
    if (groupFor(left.id) === groupFor(right.id)) {
      const other = positions.find(ball => groupFor(ball.id) !== groupFor(left.id));
      [right.id, other.id] = [other.id, right.id];
    }
  }
  // Seat each row against the one ahead. Most gaps nearly close, a few carry through the rack.
  const gap = () => 0.00075 * random() ** 3 + 1e-10;
  let previous = [rack[1]];
  let start = 2;
  for (const numbers of rows.slice(1)) {
    const row = rack.slice(start, start + numbers.length);
    let width = 0;
    for (const [i, ball] of row.entries()) {
      if (i) width += diameter + gap();
      ball.z = width;
    }
    const left = (random() - 0.5) * 0.00075 - width / 2;
    for (const ball of row) {
      ball.z += left;
      let x = footSpot;
      for (const neighbour of previous) {
        const dz = ball.z - neighbour.z;
        if (Math.abs(dz) >= diameter) continue;
        const spacing = diameter + gap();
        x = Math.max(x, neighbour.x + Math.sqrt(spacing ** 2 - dz ** 2));
      }
      ball.x = x;
    }
    start += row.length;
    previous = row;
  }
  return rack;
}

function groupFor(id) {
  if (id === 8) return null;
  return id < 8 ? 'solids' : 'stripes';
}

function foulReason(events, targets, mode, breaking, objectPockets, offTable) {
  if (events.pocketed.includes(0)) return '白球落袋';
  if (offTable.includes(0)) return '白球飞出台';
  if (offTable.length) return `${offTable[0]} 号球飞出台`;
  if (mode === 'eight' && events.illegalJump) return '跳球击点低于白球中心';
  if (events.firstHit === null) return '白球未触球';
  if (!targets.includes(events.firstHit)) return '未先碰合法目标球';
  if (objectPockets.length > 0) return '';
  if (breaking) {
    const objectRails = new Set(events.railBalls.filter((id) => id !== 0));
    return objectRails.size < 4 ? '开球未进球，且不足四颗目标球碰库' : '';
  }
  return events.railAfterContact ? '' : '触球后无球进袋或碰库';
}

function playerName(player) {
  return `玩家 ${player + 1}`;
}

export class Match {
  constructor(mode) {
    this.mode = mode;
    this.turn = 0;
    this.winner = null;
    this.groups = [null, null];
    this.isBreak = true;
    this.ballInHand = false;
    this.message = `${playerName(this.turn)}开球`;
  }

  targets(balls) {
    if (this.winner !== null) return [];
    return this.#targets(balls);
  }

  #targets(balls, pocketedThisShot = []) {
    const active = balls
      .filter(({ id, pocketed }) => id !== 0 && (!pocketed || pocketedThisShot.includes(id)))
      .map(({ id }) => id);

    if (this.mode === 'nine') return active.length ? [Math.min(...active)] : [];

    const group = this.groups[this.turn];
    const candidates = active.filter((id) => id !== 8 && (group === null || groupFor(id) === group));
    return candidates.length ? candidates : active.filter((id) => id === 8);
  }

  finishShot(events, balls) {
    const respot = [];
    if (this.winner !== null) return { respot };

    // First-contact legality depends on the balls present before this shot.
    const offTable = events.offTable ?? [];
    const targets = this.#targets(balls, [...events.pocketed, ...offTable]);
    const breaking = this.isBreak;
    const opponent = 1 - this.turn;
    const objectPockets = events.pocketed.filter((id) => id !== 0);
    const foul = foulReason(events, targets, this.mode, breaking, objectPockets, offTable);
    this.isBreak = false;
    this.ballInHand = false;

    if (this.mode === 'nine' && (objectPockets.includes(9) || offTable.includes(9))) {
      if (!foul && objectPockets.includes(9)) {
        this.winner = this.turn;
        this.message = `9 号球进袋 · ${playerName(this.winner)}获胜`;
        return { respot };
      }
      respot.push(9);
    }

    if (this.mode === 'eight' && (objectPockets.includes(8) || offTable.includes(8))) {
      if (breaking) {
        respot.push(8);
      } else {
        const reason = offTable.includes(8) ? '8 号球飞出台' : foul || (!targets.includes(8) ? '提前打进 8 号球' : '');
        this.winner = reason ? opponent : this.turn;
        this.message = `${reason || '8 号球进袋'} · ${playerName(this.winner)}获胜`;
        return { respot };
      }
    }

    if (foul) {
      this.turn = opponent;
      this.ballInHand = true;
      this.message = `${foul} · ${playerName(this.turn)}自由球`;
      return { respot };
    }

    if (!breaking && this.mode === 'eight' && this.groups[this.turn] === null) {
      const group = objectPockets.map(groupFor).find(Boolean);
      if (group) {
        this.groups[this.turn] = group;
        this.groups[opponent] = group === 'solids' ? 'stripes' : 'solids';
      }
    }

    const continues = objectPockets.some((id) => (
      this.mode === 'nine' || breaking || groupFor(id) === this.groups[this.turn]
    ));
    if (continues) {
      const reason = respot.length ? '8 号球重摆' : '进球';
      this.message = `${reason} · ${playerName(this.turn)}继续击球`;
    } else {
      this.turn = opponent;
      this.message = `换 ${playerName(this.turn)}击球`;
    }
    return { respot };
  }
}
