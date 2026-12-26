const pocketNames = ['左上', '中上', '右上', '左下', '中下', '右下'];

export function roomPower(game, previous, state, personal) {
  if (state.moving) return game.stroke ? Math.round(game.stroke.power * 100) : null;
  if (!game.match.isBreak) return personal;
  return previous?.round === state.round ? null : 93;
}

export function aimAtNumber(game, id) {
  const { balls } = game.physics;
  if (!game.canAim || !game.match.targets(balls).includes(id)) return false;
  return game.aimAt(balls.find(ball => ball.id === id));
}

export function ballLocation(game, id) {
  const ball = game.physics.balls.find(item => item.id === id);
  const { length, width } = game.table;
  const side = ball.x < -length / 6 ? '左' : ball.x > length / 6 ? '右' : '中';
  const end = ball.z < -width / 6 ? '上' : ball.z > width / 6 ? '下' : '侧';
  const area = side === '中' && end === '侧' ? '中央' : side + end;
  const distance = Math.hypot(ball.x - game.cue.x, ball.z - game.cue.z);
  return `俯视${area}，距白球 ${Math.round(distance * 100)} cm`;
}

export function rackGuide(game, quickAim = false) {
  const { match, physics } = game;
  const targets = match.targets(physics.balls).sort((a, b) => a - b);
  if (!targets.length) return { balls: [], targets, label: '' };
  const nine = match.mode === 'nine';
  const balls = nine ? physics.balls.filter(ball => ball.id && !ball.pocketed)
    .map(ball => ball.id).sort((a, b) => a - b) : targets;
  const group = match.groups[match.turn];
  const goal = nine ? `先碰 ${targets[0]} 号球`
    : targets[0] === 8 ? '打进黑八获胜'
    : group ? (group === 'solids' ? '全色球' : '花色球') : '球组开放';
  const hint = quickAim ? '点球号瞄准' : nine ? '合法进 9 获胜' : targets[0] === 8 ? ''
    : group ? `还剩 ${targets.length} 颗` : '先碰全色或花色球';
  const label = match.ballInHand ? match.message.split(' · ')[0] : [goal, hint].filter(Boolean).join(' · ');
  return { balls, targets, label };
}

export function aimFeedback(game, aim, prediction, practice) {
  if (!aim) return { label: '', warning: false };
  const line = prediction ?? aim;
  const bank = prediction?.bankPath.length > 1;
  let label;
  let warning = true;
  if (line.offTable) label = '白球预计飞出台';
  else if (line.illegalJump && game.match.mode === 'eight' && !practice?.layout) label = '低击点跳球犯规';
  else if (line.hit == null) label = aim.reachable === false ? '力度不足，母球会先停下' : '未瞄到目标球';
  else {
    label = `首碰 ${line.hit} 号球`;
    const legal = practice ? Boolean(practice.layout) || practice.target === line.hit
      : game.match.targets(game.physics.balls).includes(line.hit);
    if (!legal) label += practice ? ' · 请先碰 ' + practice.target + ' 号球' : ' · 目标球犯规';
    else if (!prediction && aim.reachable === false) label += ' · 力度不足';
    else {
      warning = false;
      if (line.objectPocket != null) label += (bank ? ' · 翻向' : ' · 指向') + pocketNames[line.objectPocket] + '袋';
      else if (bank) label += ' · 目标球碰库反弹';
    }
  }
  if (prediction?.cuePocket != null) {
    label += ' · 母球预计落袋';
    warning = true;
  }
  return { label, warning };
}

export function shotPanel(game, { replay, walk, editing, review, placing, spectator, held } = {}) {
  if (replay) return { state: 'replay', hidden: true };
  if (walk) return { state: 'walk', hidden: true };
  if (editing) return { state: 'edit', hidden: true };
  if (review) return { state: 'review', hidden: true };
  if (game.match.winner !== null) return { state: 'finished', hidden: true };
  if (game.inShot) {
    const hint = game.stroke?.motion ? `本杆力度 ${Math.round(game.stroke.power * 100)}%` : '等待球停稳';
    return { state: 'moving', label: spectator || '击球中', hint };
  }
  if (spectator) return { state: 'watch', label: spectator, hint: '轮到你时可以出杆' };
  if (placing) return { state: 'place', label: '请摆白球', hint: '点击球台摆好白球' };
  if (held) return { state: 'charge', label: '松手出杆' };
  return { state: 'aim', label: game.match.isBreak ? '开球' : '击球', hint: '长按蓄力 · 下拉再上推' };
}
