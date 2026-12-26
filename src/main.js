import {
  aimDragDelta, aimWheelDelta, bindAimDial, FINE_AIM_STEP, followsPointer, isAimDrag, powerWheelDelta, tableShortcut,
} from './aim-input.js';
import { ballName, createBallPicker, showBalls } from './ball-view.js';
import { ComputerTurn } from './computer-turn.js';
import { Game } from './game.js';
import { ImpactAudio, shotFeedback } from './impact-audio.js';
import { ManualStroke, MAX_MANUAL_GAP } from './manual-stroke.js';
import { createMatchSetup, matchChange } from './match-setup.js';
import { manageOfflineApp } from './offline-app.js';
import { normalizeSpin, powerFromCueSpeed } from './physics.js';
import { DRILLS, PracticeSession, readPracticeProgress } from './practice.js';
import { restoreRack, saveRack } from './rack-save.js';
import { createRackStorage } from './rack-storage.js';
import { createReplayView } from './replay-view.js';
import { enterRoom, normalizeRoomCode, rememberRoomSeat, resumeRoom, RoomConnection, roomSeat, roomToken } from './room-client.js';
import { PoolScene } from './scene.js';
import { tableOuterSize } from './scene-geometry.js';
import { advanceGuide } from './shot-guide.js';
import { describeSpin } from './shot-motion.js';
import { QUIET_ROLL, rollingMix, soundPosition } from './sound-space.js';
import { bindStrokeInput } from './stroke-input.js';
import { aimAtNumber, aimFeedback, rackGuide, roomPower, shotPanel } from './table-hud.js';
import { createTableLab } from './table-lab-view.js';
import { approachDistance } from './walk-view.js';
import {
  breakLineX, DEFAULT_TABLE, DEFAULT_TABLE_RESPONSE, restoreTableProfile, serializeTableProfile, withPocketMouths,
} from './table.js';
import './style.css';
import './controls.css';
import './panels.css';
import './responsive.css';

const byId = (id) => document.getElementById(id);
const host = byId('scene');
const layout = byId('layout');
const header = document.querySelector('.site-header');
const matchTrigger = byId('match-trigger');
const currentMatch = byId('current-match');
const matchSelect = byId('match-select');
const gameMenu = byId('game-menu');
const immersiveButton = byId('immersive');
const slider = byId('power');
const shootButton = byId('shoot');
const shootLabel = byId('shoot-label');
const shootHint = byId('shoot-hint');
const stageLabel = byId('stage-caption');
const dial = byId('aim-dial');
const anglePanel = byId('cue-angle-panel');
const angleToggle = byId('angle-toggle');
const aimStatus = byId('aim-status');
const breakPlacementButton = byId('break-placement');
const stanceButton = byId('stance');
const walkButton = byId('walk-view');
const walkControls = byId('walk-controls');
const walkCrouch = byId('walk-crouch');
const guidePicker = byId('guide');
const rules = byId('rules');
const roomDialog = byId('room-dialog');
const roomOpen = byId('room-open');
const roomExit = byId('room-leave');
const roomEntry = byId('room-code');
const roomCreate = byId('room-create');
const roomJoin = byId('room-join-button');
const roomLobbyStatus = byId('room-lobby-status');
const levelPicker = byId('computer-level');
const tableConfirm = byId('table-confirm');
const labDialog = byId('surface-lab');
const measureTable = byId('measure-table');
const tableLab = createTableLab(labDialog, requestTable);
const dialogOpen = () => gameMenu.open || matchSelect.open || rules.open || tableConfirm.open || labDialog.open || roomDialog.open;
const calibration = byId('pocket-calibration');
const cornerMouth = byId('corner-mouth');
const sideMouth = byId('side-mouth');
const strikePad = byId('strike-pad');
const spinLabel = byId('spin-label');
const spinReset = byId('spin-reset');
const elevationPicker = byId('cue-elevation');
const elevationValue = byId('elevation-value');
const elevationReset = byId('elevation-reset');
const practiceEntries = [byId('practice-toggle'), byId('practice-menu')];
const replayOpen = byId('replay-open');
const walkTools = walkControls.querySelector('.aim-adjust');
const practiceDemo = byId('practice-demo');
const drillPicker = byId('practice-drills');
const updateBallPicker = createBallPicker(byId('ball-picker'), id => {
  selectedBall = id;
  placement = null;
  byId('free-status').value = '已选' + ballName(id) + '，点台面摆放。';
  refresh();
  host.focus({ preventScroll: true });
});
const freeLayoutKey = 'luodai.free-layout.v1';
const replay = createReplayView(byId('replay-controls'), {
  onChange: () => { dirty = true; },
  onClose: finishReplay,
  onInterrupt: () => impactAudio.stop(),
  onImpact: (event, time, rate) => playSound(event.kind, event.strength, event, time, rate),
});
const viewButtons = [...document.querySelectorAll('[data-view]')];
const aimButtons = [...document.querySelectorAll('[data-aim-step]')];
const players = [...document.querySelectorAll('.player')];
const wins = {
  local: { eight: [0, 0], nine: [0, 0] },
  computer: { eight: [0, 0], nine: [0, 0] },
};
const groupNames = { solids: '全色 1–7', stripes: '花色 9–15' };
const modeNames = { eight: '中式八球', nine: '中式九球' };
const tapWindow = 125;
const chargeDuration = 1_100;
const playerPowers = [52, 52];
const tableKey = id => 'luodai.table.v1.' + id;

let scene;
let game;
let matchup = 'computer';
let computer;
let cancelPlanning;
let table = loadTable(DEFAULT_TABLE);
let pendingReset = null;
let dirty = true;
let animating = false;
let placement = null;
let breakPlacement = false;
let tablePointer = null;
let spinPointer = null;
let aimLocked = false;
let presetPower = 93;
let wheelRemainder = 0;
let view = 'top';
let stance = 0;
let walk = null;
let guideMode = 'enhanced';
let aimPreview = null;
let spin = { x: 0, y: 0 };
let hold = null;
let manualImpactTime = null;
let practice = null;
let suspendedRack;
let lastDrill = DRILLS[0].id;
let lastSpecial = lastDrill;
let selectedBall = 0;
let savedFreeLayout = null;
let beforeReplay;
let versionUpdating = false;
let offlineApp;
let room = null;
let roomApplied = null;
let roomPreset = 52;
let roomRequest = null;
let entryTicket = '';
let inviteFeedback = '';
const practiceProgressKey = 'luodai.practice.v1';
const rackStorage = createRackStorage('luodai.rack.v1', () => localStorage, () => sessionStorage);
const completedDrills = loadPracticeProgress();
const impactAudio = new ImpactAudio();
let dialOffset = 0;
const cancelDial = bindAimDial(dial, () => !slider.disabled && !dialogOpen(), (delta, pixels) => {
  nudgeAim(delta);
  dialOffset = (dialOffset + pixels) % 40;
  dial.style.setProperty('--offset', dialOffset + 'px');
});
const openSetup = createMatchSetup(matchSelect, levelPicker, next =>
  requestReset(next, '切换对局', '切换后会重新开球，本局进度将清除。'));

function loadPracticeProgress() {
  try {
    return readPracticeProgress(localStorage.getItem(practiceProgressKey));
  } catch {
    return {};
  }
}

function loadTable(preset) {
  try {
    return restoreTableProfile(preset, localStorage.getItem(tableKey(preset.id)));
  } catch {
    return preset;
  }
}

function rememberTable(profile) {
  try {
    localStorage.setItem(tableKey(profile.id), serializeTableProfile(profile));
  } catch {
    // This round still uses the applied profile when browser storage is unavailable.
  }
}

function rememberRack(claim = false) {
  if (!game || practice || replay.active || room) return false;
  const data = saveRack(game, {
    matchup, wins,
    controls: {
      view, stance, guideMode, spin, power: Number(slider.value),
      elevation: Number(elevationPicker.value), level: levelPicker.value,
    },
  });
  return data ? rackStorage.save(data, claim) : false;
}

function loadRack() {
  return rackStorage.load(raw => restoreRack(raw, playSound));
}

try {
  scene = new PoolScene(host, table);
  scene.setView(view);
} catch (error) {
  console.error('无法初始化 3D 球台', error);
  byId('scene-error').hidden = false;
}

function soundListener() {
  const camera = scene?.camera;
  const axes = camera?.matrixWorld.elements;
  return { eye: camera?.position, right: axes ? { x: axes[0], z: axes[2] } : null };
}

function playSound(kind, strength, point, shotTime, rate = 1) {
  const { eye, right } = soundListener();
  const { pan, distance } = soundPosition(point, eye, right);
  impactAudio.play(kind, strength, pan, shotTime, distance, rate);
}

function updateRollingAudio(balls, playing) {
  if (!playing || document.hidden || dialogOpen()) {
    impactAudio.setRolling(QUIET_ROLL);
    return;
  }
  const { eye, right } = soundListener();
  impactAudio.setRolling(rollingMix(balls, eye, right));
}

function setPower(value) {
  wheelRemainder = 0;
  presetPower = Number(value);
  slider.value = value;
  byId('power-value').value = Math.round(presetPower) + '%';
  slider.setAttribute('aria-valuetext', Math.round(presetPower) + '%');
  slider.style.setProperty('--fill', ((Number(slider.value) - 5) / 95 * 100) + '%');
  dirty = true;
}

function setSpin(x, y, snap = false) {
  if (snap) {
    if (Math.abs(x) < 0.12) x = 0;
    if (Math.abs(y) < 0.12) y = 0;
  }
  const scale = Math.max(1, Math.hypot(x, y));
  spin = { x: x / scale, y: y / scale };
  strikePad.style.setProperty('--strike-x', `${50 + 38 * spin.x}%`);
  strikePad.style.setProperty('--strike-y', `${50 - 38 * spin.y}%`);
  const label = describeSpin(spin);
  if (spinLabel.value !== label) spinLabel.value = label;
  strikePad.setAttribute('aria-label', '白球击点，' + label);
  spinReset.hidden = spin.x === 0 && spin.y === 0;
  dirty = true;
}

function showAnglePanel(open) {
  angleToggle.setAttribute('aria-expanded', open);
  anglePanel.hidden = !open;
}

function setElevation(value) {
  elevationPicker.value = value;
  elevationPicker.setAttribute('aria-valuetext', Number(value) ? value + '°' : '自动');
  elevationPicker.style.setProperty('--fill', Number(elevationPicker.value) / 52 * 100 + '%');
  dirty = true;
}

function showElevation(pitch) {
  const selected = Number(elevationPicker.value);
  const degrees = Math.round(pitch * 180 / Math.PI);
  const label = selected ? `${selected}°${degrees > selected ? ` · 贴库 ${degrees}°` : ''}`
    : degrees >= 6 ? `自动 ${degrees}°` : '自动';
  if (elevationValue.textContent !== label) elevationValue.textContent = label;
}

function chargePower(now) {
  const elapsed = Math.max(0, now - hold.started - tapWindow);
  if (!elapsed) return hold.preset;
  return Math.round(hold.preset + (100 - hold.preset) * Math.min(elapsed / chargeDuration, 1));
}

function chargeDraw(now, power) {
  const elapsed = Math.max(0, now - hold.started - tapWindow);
  return power / 100 * Math.min(elapsed / 160, 1);
}

function showCharge(power) {
  if (power === hold.displayedPower) return;
  hold.displayedPower = power;
  shootHint.textContent = `蓄力 ${Math.round(power)}% · Esc 取消`;
  shootButton.style.setProperty('--charge-fill', power + '%');
}

function beginCharge(kind, id = null, pointer = null) {
  if (hold || !scene || breakPlacement || !canControlShot() || !game.canShoot || dialogOpen()) return false;
  scene.stopCameraTransition();
  hold = {
    kind, id, started: performance.now(), preset: presetPower,
    gesture: pointer ? new ManualStroke(pointer.clientY, pointer.timeStamp) : null,
  };
  tablePointer = null;
  spinPointer = null;
  shootButton.classList.add('charging');
  showCharge(hold.preset);
  impactAudio.unlock();
  refreshControls();
  return true;
}

function endCharge(accept, duration) {
  if (!hold) return;
  const now = Number.isFinite(duration) ? hold.started + duration : performance.now();
  const power = chargePower(now);
  const draw = chargeDraw(now, power);
  hold = null;
  shootButton.classList.remove('charging', 'manual-stroke');
  dirty = true;
  refreshControls();
  if (accept) shoot(power, draw);
}

function showManualStroke(gesture) {
  const percent = Math.round(powerFromCueSpeed(gesture.speed, spin, game.match.isBreak) * 100);
  const note = gesture.speed > 0.15 && gesture.armed ? `推杆力度约 ${percent}% · Esc 取消`
    : gesture.armed ? '现在向上推杆 · Esc 取消' : '继续向下拉杆 · Esc 取消';
  if (shootHint.textContent !== note) shootHint.textContent = note;
  shootButton.style.setProperty('--charge-fill', (gesture.gap / MAX_MANUAL_GAP * 100) + '%');
  shootButton.classList.add('manual-stroke');
  shootLabel.textContent = gesture.armed ? '推杆' : '拉杆';
  updateStageLabel();
  dirty = true;
}

function usesDragAim() {
  return view === 'first' && !isPlacingCue();
}

function isComputerTurn() {
  return Boolean(computer && game.match.turn === 1 && game.match.winner === null);
}

function hasPlayerControl() {
  return !versionUpdating && !replay.active && !practice?.finished && !isComputerTurn() &&
    (!room || (roomReady() && room.seat === game.match.turn));
}

function roomReady() {
  return room.status === 'ready' && !room.pending && room.state.players === 2 && !room.state.moving &&
    roomApplied?.revision === room.state.revision;
}

function canControlShot() {
  return !walk && !practice?.editing && hasPlayerControl();
}

function isPlacingCue() {
  return hasPlayerControl() && (breakPlacement || game.match.ballInHand);
}

function canWalk() {
  return Boolean(scene && view === 'first' && !hold && !practice?.editing && !isPlacingCue()
    && (game.match.winner === null || replay.active || practice));
}

function clearWalk() {
  if (!walk) return;
  walk = null;
  tablePointer = null;
}

function toggleWalk() {
  if (dialogOpen() || (!walk && !canWalk())) return;
  if (walk) clearWalk();
  else {
    const cue = scene.cameraAnchor ?? { x: game.cue.x, z: game.cue.z, angle: game.angle };
    walk = { distance: approachDistance(scene.walkPath, cue, cue.angle), tilt: -0.07 };
    tablePointer = null;
  }
  refresh();
  host.focus({ preventScroll: true });
}

function moveWalk(distance, tilt = 0) {
  if (!walk || !canWalk() || dialogOpen()) return;
  walk = { ...walk, distance: walk.distance + distance, tilt: Math.max(-0.72, Math.min(0.65, walk.tilt + tilt)) };
  dirty = true;
}

function toggleWalkHeight() {
  if (!walk || !canWalk() || dialogOpen()) return;
  walk = { ...walk, crouch: walk.crouch ? 0 : 1 };
  walkCrouch.textContent = walk.crouch ? '站起来' : '低身看球';
  dirty = true;
}

function lookAtTable(clientX, clientY) {
  const point = scene.pointAt(clientX, clientY);
  const outer = tableOuterSize(table);
  if (!point || Math.abs(point.x) > outer.length / 2 + table.radius || Math.abs(point.z) > outer.width / 2 + table.radius) return;
  walk = { ...walk, focus: { ...point, y: table.radius }, tilt: 0 };
  dirty = true;
}

function setBreakPlacement(active) {
  breakPlacement = active;
  tablePointer = null;
  placement = null;
  scene.stopCameraTransition();
  refresh();
  host.focus({ preventScroll: true });
}

function playerName(index) {
  if (practice) return '你';
  if (room) return index === room.seat ? '你' : '球友';
  return matchup === 'computer' ? (index === 0 ? '你' : '电脑') : '玩家 ' + (index + 1);
}

function playerAction(index, action) {
  return playerName(index) + (!room && matchup === 'local' ? ' ' : '') + action;
}

function refreshAimHint() {
  const watching = !walk && (!hasPlayerControl() || game.inShot || game.match.winner !== null);
  const fine = matchMedia('(any-pointer: fine)').matches;
  const placing = isPlacingCue();
  host.dataset.aim = practice?.editing ? 'point' : walk ? 'walk' : watching ? 'watch' : usesDragAim() ? 'drag' : 'point';
  host.setAttribute('aria-disabled', watching);
  host.setAttribute('aria-label', practice?.editing ? '自由摆球，点台面摆放，或用方向键移动、回车放球'
    : walk ? '3D 台球桌，可用方向键沿库边移动或抬头低头'
    : placing ? '摆白球，点击放置，或用方向键移动、回车放球'
    : watching ? '3D 台球桌，观球中' : '3D 台球桌，可用左右方向键瞄准');
  host.setAttribute('aria-describedby', walk ? 'walk-hint' : 'aim-hint aim-status');
  byId('aim-hint').textContent = walk ? '拖动绕台 · 点击台面观察' : replay.active ? '拖动进度条或选择时间点'
    : practice?.editing ? '点台面放球 · 拖动已有的球' : practice?.finished ? '可以重打上一杆或查看回放'
    : game.match.winner !== null ? '本局结束' : game.inShot ? '球停稳后结算本杆'
    : watching ? shotStatus()
    : breakPlacement ? '点击高亮区域摆球，或返回瞄准' : placing ? '点击台面空位放置白球'
    : fine ? '左键瞄准　滚轮调力　右键击球　Shift + 滚轮微调'
    : usesDragAim() ? '左右拖动瞄准 · 上下调整眼位' : '点击台面瞄准 · 滑动刻度微调';
  stanceButton.hidden = view !== 'first' || Boolean(walk) || placing;
}

function setStance(height) {
  stance = Math.max(0, Math.min(1, height));
  stanceButton.setAttribute('aria-pressed', stance > 0.5);
  dirty = true;
}

function setView(next) {
  if (practice?.editing && next !== 'top') return;
  if (next !== 'first') clearWalk();
  view = next;
  scene?.setView(view);
  refreshControls();
  refreshAimHint();
  dirty = true;
}

function setGuide(mode) {
  guideMode = mode;
  guidePicker.value = mode;
  aimPreview = null;
  dirty = true;
}

function setImmersive(active) {
  layout.classList.toggle('is-immersive', active);
  header.inert = active;
  immersiveButton.setAttribute('aria-pressed', active);
  const label = active ? '退出沉浸' : '沉浸';
  immersiveButton.querySelector('span').textContent = label;
  immersiveButton.setAttribute('aria-label', label);
  immersiveButton.title = active ? '退出沉浸 (Esc)' : '沉浸 (F)';
}

function refreshTable() {
  const mm = (meters) => Math.round(meters * 1000);
  byId('table-spec').textContent = `台面 ${mm(table.length)} × ${mm(table.width)} mm · 角袋 ${mm(table.cornerMouth)} mm · 中袋 ${mm(table.sideMouth)} mm`;
  const customized = Object.keys(DEFAULT_TABLE_RESPONSE).some(key => table.response[key] !== DEFAULT_TABLE_RESPONSE[key]);
  byId('table-note').textContent = table.pocketNote + (customized ? ' · 自定义台面手感' : '');
  cornerMouth.value = mm(table.cornerMouth);
  sideMouth.value = mm(table.sideMouth);
}

// A normal game uses the worker. Load the local fallback only if it fails.
async function localPlan(rack) {
  const { planComputerShot } = await import('./computer.js');
  return planComputerShot(rack, Math.random, 'casual');
}

function planInBackground(rack, continuation) {
  let worker;
  try {
    worker = new Worker(new URL('./computer-worker.js', import.meta.url), { type: 'module' });
  } catch {
    return localPlan(rack);
  }
  return new Promise((resolve) => {
    const finish = (plan) => {
      if (cancelPlanning !== cancel) return;
      cancelPlanning = null;
      worker.terminate();
      resolve(plan);
    };
    const cancel = () => finish(null);
    const fallback = () => {
      if (cancelPlanning === cancel) finish(localPlan(rack));
    };
    cancelPlanning = cancel;
    worker.onmessage = ({ data }) => finish(data);
    worker.onerror = (event) => {
      event.preventDefault();
      fallback();
    };
    try {
      worker.postMessage({
        table: rack.table, match: rack.match, level: levelPicker.value, continuation,
        balls: rack.physics.balls.map(({ id, x, z, pocketed }) => ({ id, x, z, pocketed })),
      });
    } catch {
      fallback();
    }
  });
}

function resetAimInteraction() {
  clearWalk();
  placement = null;
  breakPlacement = false;
  tablePointer = null;
  spinPointer = null;
  aimLocked = false;
  aimPreview = null;
  manualImpactTime = null;
  impactAudio.stop();
  scene?.stopCameraTransition();
}

function canSwitchSession() {
  return Boolean(scene && !versionUpdating && !hold && !game.inShot && !replay.active && !dialogOpen());
}

function setPracticeStroke({ angle, power, spin: strike = 0, elevation = 0 }) {
  if (angle !== undefined) game.angle = angle;
  setPower(power * 100);
  const tip = normalizeSpin(strike);
  setSpin(tip.x, tip.y);
  setElevation(Math.round(elevation * 180 / Math.PI));
  showAnglePanel(elevation > 0 || practice.drill.id === 'jump');
  aimLocked = true;
}

function activatePracticeRack(stroke = practice.drill.start, camera = null) {
  game = practice.game;
  game.physics.onImpact = playSound;
  resetAimInteraction();
  setPracticeStroke(stroke);
  setStance(0);
  const overhead = ['stop', 'draw', 'bank', 'position', 'free'].includes(practice.drill.id);
  setView(camera ?? (overhead ? 'top' : 'first'));
  refresh();
  host.focus({ preventScroll: true });
}

function selectPractice(id) {
  if (room || !canSwitchSession() || practice?.drill.id === id) return;
  if (!practice) suspendRack();
  lastDrill = id;
  if (id === 'free') {
    try { savedFreeLayout = localStorage.getItem(freeLayoutKey) ?? savedFreeLayout; } catch { /* Play in memory. */ }
    selectedBall = 0;
    byId('free-status').value = '';
  } else lastSpecial = id;
  practice = new PracticeSession(id, table, undefined, savedFreeLayout);
  activatePracticeRack();
}

function leavePractice() {
  if (!practice || !canSwitchSession()) return;
  practice = null;
  restoreSuspendedRack();
}

function suspendRack() {
  rememberRack();
  suspendedRack = {
    game, computer, view, stance, walk, guideMode, spin, placement, breakPlacement, aimLocked,
    power: Number(slider.value), elevation: Number(elevationPicker.value), angleOpen: !anglePanel.hidden,
  };
  cancelPlanning?.();
  computer = null;
}

function restoreSuspendedRack() {
  const previous = suspendedRack;
  suspendedRack = null;
  game = previous.game;
  computer = previous.computer;
  table = game.table;
  scene.setTable(table);
  resetAimInteraction();
  placement = previous.placement;
  breakPlacement = previous.breakPlacement;
  aimLocked = previous.aimLocked;
  setPower(previous.power);
  setSpin(previous.spin.x, previous.spin.y);
  setElevation(previous.elevation);
  showAnglePanel(previous.angleOpen);
  setGuide(previous.guideMode);
  setStance(previous.stance);
  setView(previous.view);
  walk = previous.walk;
  refreshTable();
  refresh();
  host.focus({ preventScroll: true });
}

function applyRoomRack(state) {
  const past = roomApplied;
  if (past?.rack === state.rack && past.round === state.round) {
    roomApplied = state;
    return true;
  }
  let silent = true;
  const saved = restoreRack(state.rack, (...args) => { if (!silent) playSound(...args); });
  if (!saved) return false;
  const next = saved.game;
  if (past?.round === state.round) {
    if (!next.lastReplay) next.lastReplay = game.lastReplay;
    next.playerReplays = [...game.playerReplays];
  }
  if (state.moving && next.inShot) {
    let remaining = Math.min(20, state.age / 1000);
    while (next.inShot && remaining > 0) {
      const frameTime = Math.min(0.25, remaining);
      next.tick(frameTime);
      remaining -= frameTime;
    }
  }
  silent = false;
  if (next.table !== table && (!past || next.table.id !== table.id || serializeTableProfile(next.table) !== serializeTableProfile(table))) {
    table = next.table;
    scene.setTable(table);
    refreshTable();
  }
  const stroke = next.stroke;
  game = next;
  roomApplied = state;
  placement = null;
  breakPlacement = false;
  manualImpactTime = null;
  aimLocked = false;
  const power = roomPower(next, past, state, roomPreset);
  if (power !== null) setPower(power);
  if (stroke) setSpin(stroke.spin.x, stroke.spin.y);
  else if (!past || past.round !== state.round || (past.moving && !state.moving && next.match.turn === room.seat)) {
    setSpin(0, 0);
    setElevation(0);
  }
  return true;
}

function syncRoom() {
  if (!room) return;
  if (room.status === 'ended') rememberRoomSeat(null);
  const state = room.state;
  if (roomApplied?.revision !== state.revision) {
    inviteFeedback = '';
    const finishAnimation = game.inShot && roomApplied?.moving && !state.moving && state.revision === roomApplied.revision + 1;
    if (!finishAnimation) {
      if (replay.active) replay.close();
      if (!applyRoomRack(state)) room.error = '球局数据无法读取，请重新进入房间。';
    }
  }
  refresh();
}

function attachRoom(connected) {
  suspendRack();
  resetAimInteraction();
  roomApplied = null;
  roomPreset = 52;
  showAnglePanel(false);
  inviteFeedback = '';
  room = new RoomConnection(connected, syncRoom);
  if (!applyRoomRack(room.state)) {
    leaveRoom(false);
    return false;
  }
  rememberRoomSeat({ code: connected.code, seat: connected.seat, token: connected.token });
  room.watch();
  refresh();
  host.focus({ preventScroll: true });
  return true;
}

function leaveRoom(notify = true) {
  if (!room) return;
  if (replay.active) replay.close();
  endCharge(false);
  room.close({ leave: notify });
  room = null;
  roomApplied = null;
  rememberRoomSeat(null);
  restoreSuspendedRack();
}

function resetPractice(changePack = false) {
  if (!practice || !canSwitchSession()) return;
  practice.restart(changePack ? Math.random() * 2 ** 32 >>> 0 : undefined);
  activatePracticeRack();
}

function recordPracticeShot() {
  practice.recordShot();
  const id = practice.drill.id;
  if (practice.result === 'passed' && !completedDrills[id]) {
    completedDrills[id] = true;
    try {
      localStorage.setItem(practiceProgressKey, JSON.stringify(completedDrills));
    } catch {
      // Keep session progress if local storage is unavailable.
    }
  }
}

function beginReplay() {
  if (!canSwitchSession() || !game.lastReplay) return;
  beforeReplay = { view, stance, walk };
  tablePointer = null;
  const latest = game.lastReplay;
  const clips = [{ shot: latest, label: '最近一杆 · ' + playerName(latest.player) }];
  const other = game.playerReplays[1 - latest.player];
  if (other && !practice) clips.push({ shot: other, label: playerName(other.player) + '的上一杆' });
  impactAudio.unlock();
  replay.open(clips);
  setStance(0);
  setView('top');
  refresh();
  byId('replay-close').focus({ preventScroll: true });
}

function finishReplay() {
  impactAudio.stop();
  scene.stopCameraTransition();
  setStance(beforeReplay.stance);
  setView(beforeReplay.view);
  walk = beforeReplay.walk;
  beforeReplay = null;
  refresh();
  replayOpen.focus({ preventScroll: true });
}

function start(mode, nextTable = table, nextMatchup = matchup) {
  if (versionUpdating || room) return;
  endCharge(false);
  cancelPlanning?.();
  scene?.stopCameraTransition();
  if (nextTable !== table) {
    scene?.setTable(nextTable);
    rememberTable(nextTable);
  }
  table = nextTable;
  matchup = nextMatchup;
  refreshTable();
  game = new Game(mode, table, Math.random);
  game.match.turn = (wins[matchup][mode][0] + wins[matchup][mode][1]) % 2;
  computer = matchup === 'computer' ? new ComputerTurn(game, planInBackground) : null;
  game.physics.onImpact = playSound;
  resetAimInteraction();
  setPower(93);
  setSpin(0, 0);
  setElevation(0);
  showAnglePanel(false);
  refresh();
  rememberRack(true);
}

function resumeRack(saved) {
  ({ game, matchup } = saved);
  table = game.table;
  scene?.setTable(table);
  Object.assign(wins, saved.wins);
  computer = matchup === 'computer' ? new ComputerTurn(game, planInBackground) : null;
  resetAimInteraction();
  const controls = saved.controls;
  levelPicker.value = controls.level;
  setPower(controls.power);
  setSpin(controls.spin.x, controls.spin.y);
  setElevation(controls.elevation);
  showAnglePanel(controls.elevation > 0);
  setGuide(controls.guideMode);
  setStance(controls.stance);
  setView(controls.view);
  refreshTable();
  refresh();
}

function shotStatus() {
  const match = game.match;
  if (practice?.editing) return '摆球中';
  if (walk) return replay.active ? '回放 · 绕台观察' : '绕台观察';
  if (replay.active) return '单杆回放';
  if (room?.status === 'retrying') return '房间重连中';
  if (room?.status === 'ended') return '房间已结束';
  if (room?.state.players === 1) return '等待球友';
  if (room?.pending) return '正在同步';
  if (room?.state.moving && !game.inShot) return '等待结算';
  if (practice?.finished) return practice.result === 'passed' ? '练习达成' : '本杆结束';
  if (match.winner !== null) return '本局结束';
  if (isComputerTurn()) {
    if (game.inShot) return '电脑击球中';
    return computer.phase === 'aiming' ? '电脑瞄准中' : '电脑思考中';
  }
  if (game.inShot) return '击球中';
  if (hold?.gesture?.active) return hold.gesture.armed ? '手动推杆' : '手动拉杆';
  if (hold) return '蓄力中';
  if (room && match.turn !== room.seat) return match.ballInHand ? '球友自由球' : '球友回合';
  if (breakPlacement) return '摆放白球';
  if (match.ballInHand) return room || matchup === 'computer' ? '你的自由球' : playerAction(match.turn, '自由球');
  if (match.isBreak) return playerAction(match.turn, '开球');
  return room || matchup === 'computer' ? '轮到你击球' : playerAction(match.turn, '击球');
}

function turnText() {
  const match = game.match;
  if (room?.status === 'retrying') return ['正在重连', '恢复连接时会同步最新球位和球权。'];
  if (room?.status === 'ended') return ['房间已结束', '可以退出房间继续本地对局。'];
  if (room?.state.players === 1) return ['等待球友', '把房间号或邀请链接给一起打球的人。'];
  if (match.winner !== null) {
    const message = room || matchup === 'computer'
      ? match.message.replace(/玩家 ([12])/g, (_, number) => playerName(Number(number) - 1))
      : match.message;
    return [playerAction(match.winner, '获胜'), message];
  }
  if (game.inShot) return [playerAction(match.turn, '击球中'), '球停稳后结算这一杆。'];
  if (isComputerTurn()) {
    if (match.ballInHand) return ['电脑自由球', match.message.split(' · ')[0] + '。电脑正在选择白球摆放位置。'];
    if (computer.phase === 'aiming') return ['电脑瞄准中', '即将出杆。'];
    return ['电脑思考中', match.isBreak ? '电脑准备开球。' : '电脑正在选择击球线路。'];
  }
  if (room && match.turn !== room.seat) return ['轮到球友', match.ballInHand ? '球友正在摆自由球。' : '球友正在选择击球线路。'];
  if (match.ballInHand) return [playerAction(match.turn, matchup === 'computer' ? '获得自由球' : '自由球'), match.message.split(' · ')[0] + '。请点球台放置白球。'];
  if (match.isBreak) {
    return [playerAction(match.turn, '开球'), breakPlacement
      ? '将白球球心摆在开球线上或线后。' : '可在线后调整白球。'];
  }
  const targets = match.targets(game.physics.balls);
  if (match.mode === 'eight' && targets.length === 1 && targets[0] === 8)
    return [playerAction(match.turn, '击打黑八'), '将 8 号球合法打进任意球袋即可获胜。'];
  const target = match.mode === 'nine'
    ? '先碰 ' + targets[0] + ' 号球。'
    : match.groups[match.turn] ? '先碰自己的球组。' : '球组开放，合法进球后分组。';
  return [room || matchup === 'computer' ? '轮到你击球' : playerAction(match.turn, '击球'), target];
}

function updateStageLabel() {
  const label = shotStatus();
  if (stageLabel.textContent !== label) stageLabel.textContent = label;
}

function pointAtNumber(id) {
  if (dialogOpen() || slider.disabled || !aimAtNumber(game, id)) return;
  scene.stopCameraTransition();
  aimLocked = true;
  dirty = true;
  host.focus({ preventScroll: true });
}

function refreshTargets() {
  const list = byId('target-balls');
  const label = byId('target-label');
  list.hidden = label.hidden = Boolean(practice || replay.active);
  if (list.hidden) return;
  const quickAim = guideMode === 'enhanced' && !slider.disabled;
  const guide = rackGuide(game, quickAim);
  list.classList.toggle('open-table', game.match.mode === 'eight' && !game.match.groups[game.match.turn]);
  showBalls(list, guide.balls, { game, targets: guide.targets, onAim: quickAim ? pointAtNumber : null });
  label.textContent = room?.state.players === 1 ? '房间号 ' + room.code + ' · 菜单中可复制邀请'
    : room?.error || (breakPlacement ? '白球球心放在开球线上或线后' : guide.label);
}

function refreshControls() {
  const placing = isPlacingCue();
  const locked = !scene || !canControlShot() || breakPlacement || !game.canAim || Boolean(hold);
  const sessionLocked = !scene || game.inShot || Boolean(hold) || replay.active;
  shootButton.disabled = !scene || !canControlShot() || breakPlacement || !game.canShoot;
  breakPlacementButton.hidden = !scene || !canControlShot() || !game.match.isBreak || !game.canAim;
  breakPlacementButton.disabled = Boolean(hold);
  breakPlacementButton.setAttribute('aria-pressed', breakPlacement);
  breakPlacementButton.querySelector('span').textContent = breakPlacement ? '返回瞄准' : '摆白球';
  slider.disabled = locked;
  if (locked) cancelDial();
  refreshTargets();
  byId('cue-controls').setAttribute('aria-disabled', locked);
  strikePad.disabled = locked;
  spinReset.disabled = locked;
  angleToggle.disabled = elevationPicker.disabled = elevationReset.disabled = locked;
  for (const button of aimButtons) button.disabled = locked;
  const tableLocked = sessionLocked || Boolean(room);
  measureTable.disabled = tableLocked;
  byId('restart').disabled = replay.active || Boolean(room);
  byId('calibration-fields').disabled = tableLocked;
  for (const button of practiceEntries) button.disabled = sessionLocked || Boolean(room);
  roomOpen.disabled = sessionLocked || Boolean(practice) || Boolean(room);
  byId('rematch').disabled = Boolean(room && !roomReady());
  replayOpen.disabled = sessionLocked || !game.lastReplay;
  replayOpen.hidden = replay.active || Boolean(practice?.editing);
  for (const control of [drillPicker, byId('practice-special'), byId('practice-free'), byId('free-edit')]) {
    control.disabled = sessionLocked;
  }
  for (const button of viewButtons) {
    button.disabled = placing || Boolean(practice?.editing && button.dataset.view !== 'top');
    button.setAttribute('aria-pressed', button.dataset.view === (placing ? 'top' : view));
  }
  byId('practice-reset').disabled = byId('practice-retry').disabled = byId('practice-next').disabled = sessionLocked;
  byId('practice-rerack').disabled = sessionLocked;
  practiceDemo.disabled = sessionLocked || Boolean(practice?.finished);
  updateStageLabel();
  const panel = shotPanel(game, {
    replay: replay.active, walk, editing: practice?.editing, review: practice?.finished,
    placing, held: hold, spectator: !scene ? '球台不可用' : !hasPlayerControl() ? stageLabel.textContent : null,
  });
  layout.dataset.state = panel.state;
  byId('shot-panel').hidden = Boolean(panel.hidden);
  byId('guide-mode').hidden = Boolean(panel.hidden);
  byId('turn-panel').hidden = replay.active || Boolean(practice && breakPlacementButton.hidden);
  walkControls.hidden = !walk;
  walkCrouch.textContent = walk?.crouch ? '站起来' : '低身看球';
  walkButton.hidden = view !== 'first' || placing;
  walkButton.disabled = !walk && !canWalk();
  walkButton.setAttribute('aria-pressed', Boolean(walk));
  const walkText = walk ? (replay.active ? '回到镜头' : '回到瞄准') : '绕台观察';
  walkButton.querySelector('span').textContent = walkText;
  walkButton.setAttribute('aria-label', walkText);
  walkButton.title = walkText + ' (V)';
  shootButton.querySelector('kbd').hidden = shootButton.disabled || Boolean(hold);
  if (panel.hint) shootHint.textContent = panel.hint;
  if (panel.label) shootLabel.textContent = panel.label;
  offlineApp?.refresh();
}

function nextDrill() {
  return DRILLS[DRILLS.indexOf(practice.drill) + 1];
}

function refreshPractice() {
  byId('match-panel').hidden = Boolean(practice);
  byId('practice-panel').hidden = !practice || replay.active;
  const practiceHeading = byId('practice-heading');
  byId('practice-score').hidden = !practice;
  for (const button of practiceEntries) {
    button.setAttribute('aria-pressed', Boolean(practice));
    button.querySelector('span').textContent = practice ? '返回对局' : '练习室';
  }
  const result = byId('practice-result');
  result.hidden = !practice?.canRetryShot || replay.active;
  if (!practice) return;
  const { drill, target, editing } = practice;
  const free = Boolean(practice.layout);
  practiceHeading.textContent = drill.title;
  byId('practice-special').setAttribute('aria-pressed', !free);
  byId('practice-free').setAttribute('aria-pressed', free);
  byId('practice-special-options').hidden = free;
  byId('practice-progress').hidden = free;
  byId('free-editor').hidden = !editing;
  byId('free-edit').hidden = !free || editing;
  if (free) {
    if (editing) updateBallPicker(practice.layout, selectedBall);
    byId('free-remove').disabled = selectedBall === 0 || !practice.layout.some(ball => ball.id === selectedBall);
    byId('free-start').disabled = practice.layout.length < 2;
    byId('practice-objective').textContent = editing ? '布置球形' : '试打球形';
    byId('practice-tip').textContent = editing ? '选球后点台面放置，也可以直接拖动台上的球。' : drill.goal;
  } else {
    drillPicker.value = drill.id;
    for (const option of drillPicker.options) {
      const item = DRILLS[option.index];
      option.textContent = item.title + (completedDrills[item.id] ? ' ✓' : '');
    }
    byId('practice-progress').value = Object.keys(completedDrills).length + ' / ' + DRILLS.length + ' 项已达成';
    byId('practice-objective').textContent = drill.order.length > 1 && target !== null
      ? '第 ' + (practice.progress + 1) + ' 杆 · 打 ' + target + ' 号球' : drill.goal;
    byId('practice-tip').textContent = drill.tip;
  }
  byId('practice-rerack').hidden = drill.id !== 'break';
  practiceDemo.hidden = !drill.demo || practice.finished;
  byId('practice-reset').hidden = free;
  if (!result.hidden) {
    const shot = game.lastReplay;
    const first = shot.events.firstHit;
    result.dataset.result = practice.result;
    byId('practice-result-title').textContent = practice.result === 'passed' ? '练习达成'
      : practice.result === 'retry' ? '再试一杆' : '本杆反馈';
    byId('practice-result-detail').textContent = practice.feedback;
    byId('practice-metrics').textContent = (first === null ? '未碰球' : '首碰 ' + first + ' 号')
      + ' · 进袋 ' + shot.events.pocketed.filter(id => id !== 0).length + ' 颗 · 白球走距 '
      + Math.round(shot.metrics.distance * 100) + ' cm';
    byId('practice-next').hidden = practice.result !== 'passed' || !nextDrill();
  }
}

function refresh() {
  const match = game.match;
  if (walk && !canWalk()) clearWalk();
  const matchupLabel = room ? '联机对战' : matchup === 'computer' ? '人机对战' : '本地双人';
  currentMatch.textContent = practice ? '练习室' : `${modeNames[match.mode]} · ${matchupLabel}`;
  matchTrigger.disabled = Boolean(practice || replay.active || room);
  const menuMatch = byId('menu-match');
  menuMatch.disabled = matchTrigger.disabled;
  byId('menu-context').textContent = currentMatch.textContent;
  byId('menu-change').textContent = replay.active ? '回放中' : room ? '已联机' : practice ? '练习中' : '切换对局';
  const badge = byId('menu-ball');
  badge.textContent = match.mode === 'eight' ? '8' : '9';
  badge.className = 'mode-ball ' + match.mode;
  roomOpen.setAttribute('aria-pressed', Boolean(room));
  byId('computer-options').hidden = Boolean(room) || matchup !== 'computer';
  byId('room-card').hidden = !room;
  if (room) {
    byId('room-display-code').value = room.code;
    byId('room-state').textContent = room.status === 'retrying' ? '正在重连' : room.status === 'ended' ? '房间已结束' :
      room.error || inviteFeedback || (room.state.players === 1 ? '等待球友进入' :
        room.state.connected[1 - room.seat] ? '球友已连接' : '球友暂离，球局仍可恢复');
  }
  players.forEach((player, index) => {
    const active = match.turn === index && match.winner === null && !replay.active && (!room || room.state.players > 1);
    player.hidden = Boolean(practice);
    player.classList.toggle('computer', index === 1 && !room && matchup === 'computer');
    player.setAttribute('aria-current', active);
    player.querySelector('.player-name strong').textContent = playerName(index);
    const group = player.querySelector('.group');
    group.textContent = match.mode === 'eight' ? groupNames[match.groups[index]] || '待分组'
      : index === 1 && !room && matchup === 'computer' ? levelPicker.selectedOptions[0].text : '';
    group.hidden = !group.textContent;
    const score = room?.state.wins[index] ?? wins[matchup][match.mode][index];
    player.querySelector('.score strong').textContent = String(score).padStart(2, '0');
  });
  const score = room?.state.wins ?? wins[matchup][match.mode];
  byId('round-score').textContent = practice ? '练习中' : playerName(0) + '  ' + score.join('  ∶  ') + '  ' + playerName(1);

  const [title, detail] = turnText();
  byId('turn-title').textContent = title;
  const crossed = !game.inShot && !match.isBreak && game.lastReplay?.events.breakLineBalls;
  byId('turn-detail').textContent = crossed ? `开球有 ${crossed.length} 颗目标球过线。${detail}` : detail;
  refreshControls();
  refreshAimHint();
  refreshPractice();
  byId('win').hidden = Boolean(practice) || replay.active || match.winner === null;
  if (match.winner !== null) {
    byId('winner').textContent = title;
    byId('win-detail').textContent = detail.split(' · ')[0];
  }

  const potted = game.physics.balls
    .filter(ball => ball.pocketed && !ball.offTable && ball.id !== 0)
    .map(ball => ball.id)
    .sort((first, second) => first - second);
  byId('empty-history').hidden = potted.length > 0;
  showBalls(byId('potted-balls'), potted);
  dirty = true;
}

function shoot(power = presetPower, charge = 0) {
  if (hold || !scene || breakPlacement || !canControlShot() || !game.canShoot || dialogOpen()) return;
  impactAudio.unlock();
  const pitch = Number(elevationPicker.value) * Math.PI / 180;
  if (room) {
    room.send({ type: 'shoot', angle: game.angle, power: power / 100, spin, charge, pitch });
    return;
  }
  if (!game.shoot(power / 100, spin, charge, pitch)) return;
  afterLaunch();
}

function afterLaunch() {
  practice?.rememberStroke(Number(elevationPicker.value) * Math.PI / 180);
  aimPreview = null;
  scene.stopCameraTransition();
  aimLocked = false;
  placement = null;
  refresh();
  rememberRack(true);
}

function updatePoint(point) {
  if (!canControlShot()) return;
  if (isPlacingCue()) {
    const inCloth = point && Math.abs(point.x) <= table.length / 2 && Math.abs(point.z) <= table.width / 2;
    if (!inCloth) placement = null;
    else {
      const valid = breakPlacement ? game.canPlaceBreakCue(point) : game.physics.canPlace(0, point.x, point.z);
      placement = { ...point, valid };
    }
  } else if (game.aimAt(point)) {
    scene.stopCameraTransition();
  }
  dirty = true;
}

function placeCue() {
  if (!isPlacingCue() || !placement?.valid) return;
  if (room) {
    room.send({ type: breakPlacement ? 'place-break' : 'place', x: placement.x, z: placement.z });
    return;
  }
  const applied = breakPlacement ? game.placeBreakCue(placement) : game.placeCue(placement);
  if (!applied) return;
  aimLocked = true;
  if (breakPlacement) setBreakPlacement(false);
  else {
    placement = null;
    refresh();
  }
  rememberRack(true);
}

function nudgeAim(amount) {
  if (!amount || hold || isPlacingCue() || !canControlShot() || !game.canAim) return;
  scene.stopCameraTransition();
  game.angle += amount;
  aimLocked = true;
  dirty = true;
}

function previewLayoutPlacement(point) {
  const id = selectedBall;
  placement = point ? { x: point.x, z: point.z, valid: game.physics.canPlace(id, point.x, point.z),
    dragging: Boolean(tablePointer?.picked) } : null;
  dirty = true;
}

function applyLayoutEdit(message) {
  game = practice.game;
  game.physics.onImpact = playSound;
  placement = null;
  aimPreview = null;
  byId('free-status').value = message;
  savedFreeLayout = JSON.stringify(practice.layout);
  try { localStorage.setItem(freeLayoutKey, savedFreeLayout); } catch { /* Keep the layout in this session. */ }
  refresh();
}

function placeSelectedBall(point) {
  if (practice.placeBall(selectedBall, point)) {
    applyLayoutEdit(ballName(selectedBall) + '已摆好');
  } else {
    byId('free-status').value = '换个空位，球要放在台面内，并与其他球错开。';
  }
}

host.addEventListener('pointerdown', (event) => {
  if (hold || !scene || dialogOpen() || !event.isPrimary) return;
  if (event.pointerType === 'mouse' && event.button === 2 && !event.ctrlKey && !event.metaKey) {
    if (!tablePointer && canControlShot() && !isPlacingCue() && game.canShoot) {
      event.preventDefault();
      host.focus({ preventScroll: true });
      shoot();
    }
    return;
  }
  if (event.button !== 0 || (event.pointerType === 'mouse' && event.ctrlKey)) return;
  if (practice?.editing) {
    const point = scene.pointAt(event.clientX, event.clientY);
    const picked = point && game.physics.balls.find(ball => Math.hypot(ball.x - point.x, ball.z - point.z) <= table.radius * 1.25);
    if (picked) selectedBall = picked.id;
    tablePointer = { id: event.pointerId, editing: true, picked, x: event.clientX, y: event.clientY,
      offsetX: picked ? picked.x - point.x : 0, offsetZ: picked ? picked.z - point.z : 0 };
    host.setPointerCapture(event.pointerId);
    previewLayoutPlacement(picked ?? point);
    refreshPractice();
    return;
  }
  if (!walk && (!canControlShot() || game.inShot)) return;
  const mouse = event.pointerType === 'mouse';
  const relative = !walk && !isPlacingCue() && (usesDragAim() || event.shiftKey || (mouse && aimLocked));
  tablePointer = {
    id: event.pointerId, x: event.clientX, y: event.clientY, lastX: event.clientX, lastY: event.clientY,
    dragged: false, mouse, relative,
  };
  host.setPointerCapture(event.pointerId);
  if (!walk && !relative) updatePoint(scene.pointAt(event.clientX, event.clientY));
});

host.addEventListener('contextmenu', event => {
  if (!event.ctrlKey && !event.metaKey) event.preventDefault();
});

function layoutPoint(event) {
  const point = scene.pointAt(event.clientX, event.clientY);
  if (point && tablePointer?.editing) {
    point.x += tablePointer.offsetX;
    point.z += tablePointer.offsetZ;
  }
  return point;
}

function moveTableDrag(event, gesture) {
  const { clientX, clientY } = event;
  if (!gesture.dragged && !isAimDrag(clientX - gesture.x, clientY - gesture.y, gesture.relative && gesture.mouse)) return;
  gesture.dragged = true;
  const dx = clientX - gesture.lastX;
  const dy = gesture.lastY - clientY;
  if (walk) {
    const sensitivity = event.shiftKey ? 0.25 : 1;
    moveWalk(dx * sensitivity * 2.65 / Math.max(290, host.clientWidth),
      dy * sensitivity * 0.92 / Math.max(150, host.clientHeight));
  } else {
    nudgeAim(aimDragDelta(gesture.lastX - gesture.x, clientX - gesture.x, host.clientWidth,
      { mouse: gesture.mouse, fine: event.shiftKey }));
    if (usesDragAim()) setStance(stance + dy / 165);
  }
  gesture.lastX = clientX;
  gesture.lastY = clientY;
}

host.addEventListener('pointermove', (event) => {
  if (hold || !scene || dialogOpen() || !event.isPrimary) return;
  if (practice?.editing) {
    previewLayoutPlacement(layoutPoint(event));
    return;
  }
  if (!walk && (!canControlShot() || game.inShot)) return;
  if (walk || usesDragAim() || tablePointer?.relative) {
    if (tablePointer?.id === event.pointerId && (walk || game.canAim)) {
      moveTableDrag(event, tablePointer);
    }
    return;
  }
  if (followsPointer(tablePointer, event.pointerId, isPlacingCue()))
    updatePoint(scene.pointAt(event.clientX, event.clientY));
});
host.addEventListener('pointerup', (event) => {
  if (tablePointer?.id !== event.pointerId) return;
  const gesture = tablePointer;
  if (gesture.editing) {
    const point = layoutPoint(event);
    tablePointer = null;
    if (!practice?.editing || dialogOpen()) return;
    if (gesture.picked && !isAimDrag(event.clientX - gesture.x, event.clientY - gesture.y, false)) {
      byId('free-status').value = '已选' + ballName(selectedBall) + '，点空位可移动。';
    } else placeSelectedBall(point);
    placement = null;
    dirty = true;
    return;
  }
  tablePointer = null;
  if (dialogOpen()) return;
  if (walk) {
    moveTableDrag(event, gesture);
    if (!gesture.dragged) lookAtTable(event.clientX, event.clientY);
    return;
  }
  if (!canControlShot()) return;
  if (gesture.relative) {
    moveTableDrag(event, gesture);
    if (gesture.dragged) return;
  }
  const point = scene.pointAt(event.clientX, event.clientY);
  if (gesture.relative && (!point || Math.abs(point.x) > table.length / 2 + table.radius
    || Math.abs(point.z) > table.width / 2 + table.radius)) return;
  updatePoint(point);
  if (isPlacingCue()) placeCue();
  else if (game.canAim) {
    aimLocked = true;
  }
});
host.addEventListener('lostpointercapture', (event) => {
  if (tablePointer?.id === event.pointerId) {
    if (tablePointer.editing) { placement = null; dirty = true; }
    tablePointer = null;
  }
});
host.addEventListener('pointerleave', () => {
  if (!replay.active && !tablePointer && placement) {
    placement = null;
    dirty = true;
  }
});
host.addEventListener('wheel', (event) => {
  if (!scene || dialogOpen() || hold || tablePointer || event.ctrlKey || event.metaKey ||
    !canControlShot() || isPlacingCue() || !game.canAim) return;
  const delta = event.deltaY || (event.shiftKey ? event.deltaX : 0);
  if (!delta) return;
  event.preventDefault();
  if (event.shiftKey) nudgeAim(aimWheelDelta(delta, event.deltaMode));
  else {
    const next = Math.max(5, Math.min(100, Number(slider.value) + wheelRemainder + powerWheelDelta(delta, event.deltaMode)));
    setPlayerPower(Math.round(next));
    wheelRemainder = next - Number(slider.value);
  }
}, { passive: false });

const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };

function strikeAt(event) {
  const rect = strikePad.getBoundingClientRect();
  const x = (event.clientX - rect.left - rect.width / 2) / (rect.width * 0.38);
  const y = (rect.top + rect.height / 2 - event.clientY) / (rect.height * 0.38);
  setSpin(x, y, true);
}

strikePad.addEventListener('pointerdown', (event) => {
  if (!event.isPrimary || event.button !== 0 || strikePad.disabled) return;
  spinPointer = event.pointerId;
  strikePad.setPointerCapture(spinPointer);
  strikeAt(event);
});
strikePad.addEventListener('pointermove', (event) => {
  if (spinPointer === event.pointerId && !strikePad.disabled) strikeAt(event);
});
strikePad.addEventListener('pointerup', (event) => {
  if (spinPointer !== event.pointerId || strikePad.disabled) return;
  spinPointer = null;
  strikeAt(event);
  host.focus({ preventScroll: true });
});
strikePad.addEventListener('lostpointercapture', (event) => {
  if (spinPointer === event.pointerId) spinPointer = null;
});
strikePad.addEventListener('keydown', (event) => {
  if (strikePad.disabled) return;
  if (event.key === 'Home') {
    event.preventDefault();
    setSpin(0, 0);
  } else if (directions[event.key]) {
    event.preventDefault();
    const [dx, dy] = directions[event.key];
    const step = event.shiftKey ? 0.04 : 0.16;
    setSpin(spin.x + dx * step, spin.y + dy * step);
  }
});
strikePad.addEventListener('click', (event) => {
  if (!strikePad.disabled && !event.pointerType && event.detail === 0) setSpin(0, 0);
});
spinReset.addEventListener('click', (event) => {
  if (spinReset.disabled) return;
  setSpin(0, 0);
  const focus = event.pointerType || event.detail > 0 ? host : strikePad;
  focus.focus({ preventScroll: true });
});
elevationPicker.addEventListener('input', () => setElevation(elevationPicker.value));
elevationReset.addEventListener('click', () => setElevation(0));
angleToggle.addEventListener('click', () => showAnglePanel(anglePanel.hidden));

bindStrokeInput(shootButton, {
  begin: event => beginCharge('pointer', event.pointerId, event),
  current: () => hold,
  draw: showManualStroke,
  impact: (motion) => {
    endCharge(false);
    const power = powerFromCueSpeed(motion.speed, spin, game.match.isBreak);
    const pitch = Number(elevationPicker.value) * Math.PI / 180;
    if (dialogOpen() || !canControlShot()) return;
    if (room) {
      room.send({ type: 'shoot', angle: game.angle, power, spin, charge: 0, pitch, motion });
      return;
    }
    if (game.strike(power, spin, pitch, motion)) {
      manualImpactTime = performance.now();
      afterLaunch();
    }
  },
  release: endCharge,
  activate: shoot,
});

window.addEventListener('blur', () => endCharge(false));
window.addEventListener('pagehide', () => { impactAudio.stop(); rememberRack(); });
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    endCharge(false);
    impactAudio.stop();
  }
});
window.addEventListener('keydown', (event) => {
  if (event.code === 'Escape' && hold) {
    event.preventDefault();
    endCharge(false);
    return;
  }
  if (event.code === 'Escape' && !anglePanel.hidden && !dialogOpen() && !isPlacingCue() && !byId('shot-panel').hidden) {
    event.preventDefault();
    showAnglePanel(false);
    host.focus({ preventScroll: true });
    return;
  }
  if (event.code === 'Escape' && walk && !dialogOpen()) {
    event.preventDefault();
    toggleWalk();
    return;
  }
  if (event.code === 'Escape' && replay.active && !dialogOpen()) {
    event.preventDefault();
    replay.close();
    return;
  }
  if (event.code === 'Escape' && layout.classList.contains('is-immersive') && !dialogOpen() && !breakPlacement) {
    event.preventDefault();
    setImmersive(false);
    return;
  }
  if (!scene || dialogOpen() || event.defaultPrevented
    || event.metaKey || event.ctrlKey || event.altKey) return;
  const editing = event.target.closest?.('input, select, textarea, [contenteditable="true"]');
  const shortcut = tableShortcut(event, { editing, held: hold || tablePointer || spinPointer !== null });
  if (shortcut) {
    event.preventDefault();
    if (shortcut === 'camera' && !isPlacingCue()) setView(view === 'first' ? 'top' : 'first');
    if (shortcut === 'immersive') setImmersive(!layout.classList.contains('is-immersive'));
    if (shortcut === 'replay') {
      if (replay.active) replay.close();
      else beginReplay();
    }
    return;
  }
  if (event.code === 'KeyV' && !editing && !event.repeat && (walk || canWalk())) {
    event.preventDefault();
    toggleWalk();
    return;
  }
  if (walk) {
    if (!editing && !event.repeat && event.code === 'KeyC') {
      event.preventDefault();
      toggleWalkHeight();
    } else if (!editing && directions[event.key]) {
      event.preventDefault();
      const [dx, dy] = directions[event.key];
      const step = event.shiftKey ? 0.03 : event.repeat ? 0.08 : 0.26;
      moveWalk(dx * step, dy * step * 0.37);
    } else if (event.code === 'Space' && !event.target.closest?.('button, input, select, textarea, summary, [contenteditable=true]')) {
      event.preventDefault();
    }
    return;
  }
  if (practice?.editing && event.target === host) {
    const id = selectedBall;
    if (event.key === 'Enter') {
      event.preventDefault();
      if (placement) placeSelectedBall(placement);
    } else if (directions[event.key]) {
      event.preventDefault();
      const [dx, dy] = directions[event.key];
      const cursor = placement ?? game.physics.balls.find(ball => ball.id === id) ?? { x: 0, z: 0 };
      const step = event.shiftKey ? 0.006 : table.radius;
      const x = Math.max(-table.length / 2 + table.radius, Math.min(table.length / 2 - table.radius, cursor.x + dx * step));
      const z = Math.max(-table.width / 2 + table.radius, Math.min(table.width / 2 - table.radius, cursor.z - dy * step));
      previewLayoutPlacement({ x, z });
    }
    return;
  }
  if (!canControlShot()) return;
  if (event.code === 'Escape' && breakPlacement) {
    event.preventDefault();
    setBreakPlacement(false);
    return;
  }
  if (event.target !== shootButton && event.target.closest?.('button, input, select, textarea, summary, [contenteditable=true]')) return;
  if (event.code === 'Space') {
    event.preventDefault();
    if (!event.repeat) beginCharge('keyboard');
    return;
  }
  if (event.target === host && isPlacingCue()) {
    if (event.key === 'Enter') {
      event.preventDefault();
      placeCue();
    } else if (directions[event.key]) {
      event.preventDefault();
      const [dx, dy] = directions[event.key];
      const { x, z } = placement || (breakPlacement ? game.cue : { x: breakLineX(table), z: 0 });
      const edgeX = table.length / 2 - table.radius - 0.001;
      const edgeZ = table.width / 2 - table.radius - 0.001;
      const maxX = breakPlacement ? breakLineX(table) : edgeX;
      updatePoint({
        x: Math.min(maxX, Math.max(-edgeX, x + dx * 0.028)),
        z: Math.min(edgeZ, Math.max(-edgeZ, z - dy * 0.028)),
      });
    }
    return;
  }
  if (game.canAim && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
    event.preventDefault();
    const direction = event.key === 'ArrowLeft' ? -1 : 1;
    nudgeAim(direction * (event.shiftKey ? FINE_AIM_STEP : 0.012));
  }
});
window.addEventListener('keyup', (event) => {
  if (event.code === 'Space' && hold?.kind === 'keyboard') {
    event.preventDefault();
    endCharge(true);
  }
});

breakPlacementButton.addEventListener('click', () => {
  if (scene && !hold && canControlShot() && game.match.isBreak && game.canAim) setBreakPlacement(!breakPlacement);
});

for (const drill of DRILLS) drillPicker.add(new Option(drill.title, drill.id));
drillPicker.addEventListener('change', () => selectPractice(drillPicker.value));
byId('practice-special').addEventListener('click', () => selectPractice(lastSpecial));
byId('practice-free').addEventListener('click', () => selectPractice('free'));
for (const entry of practiceEntries) {
  entry.addEventListener('click', () => {
    if (gameMenu.open) gameMenu.close();
    if (practice) leavePractice();
    else selectPractice(lastDrill);
  });
}
byId('practice-retry').addEventListener('click', () => {
  if (!practice || !canSwitchSession()) return;
  const stroke = practice.retryShot();
  if (stroke) activatePracticeRack(stroke, view);
});
byId('free-remove').addEventListener('click', () => {
  if (practice?.removeBall(selectedBall)) applyLayoutEdit('已移除' + ballName(selectedBall));
});
byId('free-start').addEventListener('click', () => {
  if (canSwitchSession() && practice?.startFreeShot()) activatePracticeRack();
});
byId('free-edit').addEventListener('click', () => {
  if (!practice?.layout || !canSwitchSession()) return;
  practice.editLayout();
  byId('free-status').value = '';
  activatePracticeRack();
});
byId('practice-reset').addEventListener('click', () => resetPractice());
byId('practice-rerack').addEventListener('click', () => resetPractice(true));
byId('practice-next').addEventListener('click', () => {
  if (practice && nextDrill()) selectPractice(nextDrill().id);
});
practiceDemo.addEventListener('click', () => {
  if (!canSwitchSession() || !practice?.drill.demo || practice.finished) return;
  clearWalk();
  setPracticeStroke(practice.drill.demo);
  refresh();
  host.focus({ preventScroll: true });
});
replayOpen.addEventListener('click', beginReplay);

function showRoomLobby(code = null, message = '') {
  if (room || practice || !canSwitchSession()) return;
  if (code) roomEntry.value = code;
  roomEntry.removeAttribute('aria-invalid');
  byId('room-settings').textContent = modeNames[game.match.mode] + ' · ' + table.name;
  roomLobbyStatus.textContent = message;
  roomDialog.showModal();
  if (code) roomEntry.focus();
}

async function connectFromLobby(code) {
  if (!roomDialog.open || roomRequest) return;
  const controller = new AbortController();
  roomRequest = controller;
  roomCreate.disabled = roomJoin.disabled = roomEntry.readOnly = true;
  roomEntry.removeAttribute('aria-invalid');
  roomDialog.setAttribute('aria-busy', 'true');
  roomLobbyStatus.textContent = code ? '正在加入房间…' : '正在创建房间…';
  try {
    const original = roomSeat();
    const token = original?.code === code ? original.token : (entryTicket ||= roomToken());
    const connected = await enterRoom({ code, token, signal: controller.signal,
      settings: { mode: game.match.mode, table: table.id, profile: serializeTableProfile(table) } });
    if (controller.signal.aborted || !roomDialog.open) return;
    roomDialog.close();
    if (attachRoom(connected)) entryTicket = '';
  } catch (error) {
    if (controller.signal.aborted) return;
    roomLobbyStatus.textContent = Number.isFinite(error.status) ? error.message : '连接失败，请检查网络后重试。';
    if (code && error.status === 404) {
      roomEntry.setAttribute('aria-invalid', 'true');
      roomEntry.focus();
      roomEntry.select();
    }
  } finally {
    if (roomRequest === controller) {
      roomRequest = null;
      roomCreate.disabled = roomJoin.disabled = roomEntry.readOnly = false;
      roomDialog.removeAttribute('aria-busy');
    }
  }
}

roomOpen.addEventListener('click', () => {
  gameMenu.close();
  showRoomLobby();
});
roomCreate.addEventListener('click', () => connectFromLobby(null));
byId('room-join').addEventListener('submit', event => {
  event.preventDefault();
  const code = normalizeRoomCode(roomEntry.value);
  if (code) {
    roomEntry.value = code;
    connectFromLobby(code);
  } else {
    roomEntry.setAttribute('aria-invalid', 'true');
    roomLobbyStatus.textContent = '请填满 6 位，只用字母和数字 2–9。';
    roomEntry.focus();
  }
});
roomEntry.addEventListener('input', () => {
  roomEntry.removeAttribute('aria-invalid');
  roomLobbyStatus.textContent = '';
});
roomDialog.addEventListener('close', () => roomRequest?.abort());
roomExit.addEventListener('click', () => {
  gameMenu.close();
  leaveRoom();
});
byId('room-share').addEventListener('click', async () => {
  if (!room) return;
  const code = room.code;
  try {
    const invite = new URL('./', document.baseURI);
    invite.searchParams.set('room', code);
    await navigator.clipboard.writeText(invite.href);
    inviteFeedback = '邀请链接已复制';
  } catch { inviteFeedback = '可分享上方的房间号'; }
  if (room?.code === code) refresh();
});

function openGamePanel(panel) {
  if (dialogOpen() || versionUpdating) return;
  endCharge(false);
  panel.showModal();
}

matchTrigger.addEventListener('click', () => {
  if (dialogOpen() || versionUpdating) return;
  endCharge(false);
  openSetup(game.match.mode, matchup);
});
byId('menu-match').addEventListener('click', () => {
  gameMenu.close();
  matchTrigger.click();
});
byId('menu-trigger').addEventListener('click', () => openGamePanel(gameMenu));
levelPicker.addEventListener('change', () => {
  refresh();
  rememberRack(true);
});

for (const button of viewButtons) {
  button.addEventListener('click', event => {
    setView(button.dataset.view);
    if (event.pointerType || event.detail > 0) host.focus({ preventScroll: true });
  });
}
for (const button of aimButtons) {
  button.addEventListener('click', (event) => {
    nudgeAim(Number(button.dataset.aimStep) * FINE_AIM_STEP);
    if (event.pointerType || event.detail > 0) host.focus({ preventScroll: true });
  });
}
stanceButton.addEventListener('click', () => setStance(stance > 0.5 ? 0 : 1));
walkButton.addEventListener('click', toggleWalk);
walkCrouch.addEventListener('click', toggleWalkHeight);
for (const button of walkTools.querySelectorAll('[data-walk-step]')) {
  button.addEventListener('click', () => moveWalk(Number(button.dataset.walkStep) * 0.42));
}
immersiveButton.addEventListener('click', () => setImmersive(!layout.classList.contains('is-immersive')));
guidePicker.addEventListener('change', () => {
  setGuide(guidePicker.value);
  refreshTargets();
  rememberRack(true);
  host.focus({ preventScroll: true });
});

function setPlayerPower(value) {
  setPower(value);
  if (practice || game.match.isBreak) return;
  if (room) roomPreset = Number(slider.value);
  else playerPowers[game.match.turn] = Number(slider.value);
}
slider.addEventListener('input', () => {
  if (!slider.disabled) setPlayerPower(slider.value);
});
slider.addEventListener('pointerup', () => host.focus({ preventScroll: true }));

function applyMatchChange(next, action) {
  if (next.level) levelPicker.value = next.level;
  if (action === 'keep') {
    refresh();
    rememberRack(true);
  } else start(next.mode ?? game.match.mode, next.table, next.matchup);
}

function requestReset(next, title, note) {
  if (practice || replay.active || room) return;
  const action = matchChange(game, { mode: game.match.mode, matchup }, next);
  if (action !== 'confirm') {
    applyMatchChange(next, action);
    return;
  }
  pendingReset = next;
  byId('table-confirm-title').textContent = title;
  tableConfirm.querySelector('.dialog-note').textContent = note;
  tableConfirm.returnValue = '';
  tableConfirm.showModal();
}

function requestTable(next) {
  if (!next || next === table) return;
  refreshTable();
  requestReset({ table: next }, '更新球台', '更新球台设置会重新开球，本局进度将清除。');
}

measureTable.addEventListener('click', () => tableLab.open(table));
calibration.addEventListener('submit', (event) => {
  event.preventDefault();
  if (hold || game.inShot || !calibration.reportValidity()) return;
  const corner = cornerMouth.valueAsNumber;
  const side = sideMouth.valueAsNumber;
  if (Math.round(table.cornerMouth * 1000) === corner && Math.round(table.sideMouth * 1000) === side) return;
  requestTable(withPocketMouths(table, corner, side));
});
tableConfirm.addEventListener('close', () => {
  const next = pendingReset;
  pendingReset = null;
  if (next && tableConfirm.returnValue === 'confirm') applyMatchChange(next, 'start');
});
byId('restart').addEventListener('click', () => {
  gameMenu.close();
  requestReset({ restart: true }, '重新摆球', '重新开球将清除本局进度，已获胜的局数保留。');
});
byId('rematch').addEventListener('click', () => {
  if (room) room.send({ type: 'rematch' });
  else start(game.match.mode);
});
const soundButtons = [byId('sound'), byId('sound-toggle')];
function syncSoundButtons() {
  const volume = Math.round(impactAudio.volume * 100);
  for (const button of soundButtons) {
    button.setAttribute('aria-pressed', impactAudio.enabled);
    button.setAttribute('aria-keyshortcuts', 'ArrowUp ArrowDown');
    button.title = '开关音效 · 音量 ' + volume + '% · ↑↓ 调节';
    button.setAttribute('aria-description', button.title);
  }
  byId('sound').querySelector('span').textContent = impactAudio.enabled ? '音效开' : '音效关';
}

for (const button of soundButtons) {
  button.addEventListener('click', () => {
    impactAudio.enabled = !impactAudio.enabled;
    syncSoundButtons();
    if (impactAudio.enabled) {
      impactAudio.unlock();
      impactAudio.feedback('menu');
    }
  });
  button.addEventListener('keydown', event => {
    if (event.altKey || event.ctrlKey || event.metaKey || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    const step = event.key === 'ArrowUp' ? 1 : -1;
    impactAudio.volume = Math.max(1, Math.round(impactAudio.volume * 10) + step) / 10;
    syncSoundButtons();
    impactAudio.unlock();
    impactAudio.feedback('menu');
  });
}
syncSoundButtons();

// Also unlock for spectators joining a room before the first local shot.
const unlockFromGesture = event => {
  if (event.isTrusted && !event.repeat && !event.target.closest?.('#sound, #sound-toggle')) impactAudio.unlock();
};
document.addEventListener('pointerup', unlockFromGesture, true);
document.addEventListener('keydown', unlockFromGesture, true);
document.addEventListener('click', event => {
  const button = event.target.closest?.('button');
  if (!event.isTrusted || !button || button.disabled) return;
  if (button.matches('#menu-trigger, #menu-match, #match-trigger, #match-apply, #room-open, ' +
      '#practice-menu, #practice-toggle, #practice-demo, #practice-retry, [data-matchup], [data-mode]')) {
    impactAudio.feedback('menu');
  }
});
byId('help').addEventListener('click', () => {
  endCharge(false);
  const mode = game.match.mode;
  byId('rules-title').textContent = modeNames[mode] + ' · 玩法';
  const modeRules = mode === 'eight'
    ? '<li>开球后球组开放。第一颗合法进袋球决定你的球组，全色 1–7，花色 9–15。</li><li>清完本组后，合法打进 8 号球即获胜。提前打进或进 8 时犯规则判负。</li><li>开球进 8 号球，8 号球重摆。</li>'
    : '<li>每杆先碰桌面上号码最小的目标球。</li><li>合法打进 9 号球就赢，包括组合球和开球。犯规进 9 时，9 号球重摆。</li>';
  byId('rules-body').innerHTML = '<h3>休闲对局规则</h3><ul>' + modeRules
    + '<li>开球时白球球心须在开球线上或线后，且须进球或至少四颗目标球碰库。其余杆在合法触球后须有球进袋或碰库。</li><li>合法进自己的目标球可继续击球。犯规换手，对手可在台面上自由摆放白球。</li></ul>'
    + '<h3>操作</h3><ul><li>点台面快速瞄准。第一人称下可左右拖动转向、上下拖动调整眼位。左右拖动微调尺、点箭头或用左右方向键微调，按住 Shift 可以调得更细。</li><li>桌面可在球台上滚轮调力度、右键击球，按住 Shift 滚轮微调方向。</li><li>「辅助线」有增强、经典和关闭三档。增强档可点合法球号对准球心，挡球仍会影响首碰。俯视时静止球的号码朝上。青色虚线和圆圈显示母球走位及停点，橙色虚线显示翻袋路线。按 T 切换视角，F 切换沉浸，R 打开或退出回放。按 Esc 可返回。</li><li>短按击球键或空格会沿用滑杆的力度。按住不动会蓄力，松手出杆。</li><li>按住击球按钮向下拉，再向上推。推得越快，出球越快。手动拉杆后，中途松手或按 Esc 可取消。</li><li>在白球盘上点击或拖动击点。上、下是高杆、低杆，左、右是加塞，斜着选可以叠加杆法。</li><li>展开「架杆」可调仰角。抬杆向下击球能让白球跳起，小角度加塞能打出弧线。飞出台面判犯规，八球用低于白球中心的击点越过挡球也判犯规。</li><li>顶部「练习室」可选专项练习或自己摆球。「重打上一杆」恢复刚出杆前的球位和参数，「返回对局」继续原来的球局。击球后可打开「单杆回放」，查看慢动作和白球轨迹。</li></ul>';
  rules.showModal();
});

function updateAimPreview(power, elevation) {
  const key = [game.angle, power, spin.x, spin.y, elevation, game.cue.x, game.cue.z, game.match.isBreak, guideMode].join('|');
  if (aimPreview?.game !== game || aimPreview.key !== key) {
    aimPreview = {
      game, key, aim: game.previewStroke(power, spin, elevation), prediction: null,
      trace: guideMode === 'enhanced' ? game.traceGuide(power, spin, elevation) : null,
    };
  }
  advanceGuide(aimPreview);
}

function showAim(aim, prediction = null) {
  const { label, warning } = aimFeedback(game, aim, prediction, practice);
  const key = byId('guide-key');
  key.children[0].hidden = !prediction?.stop;
  key.children[1].hidden = !(prediction?.bankPath.length > 1);
  key.hidden = key.children[0].hidden && key.children[1].hidden;
  if (aimStatus.textContent !== label) aimStatus.textContent = label;
  const predictionPanel = byId('prediction');
  predictionPanel.hidden = !label;
  predictionPanel.classList.toggle('aim-invalid', warning);
}

let previous = performance.now();
function frame(now) {
  const dt = (now - previous) / 1000;
  previous = now;
  if (replay.active) {
    const changed = replay.tick(document.hidden || dialogOpen() ? 0 : Math.min(dt, 0.1));
    if (dirty || changed || animating || scene.needsResize || scene.needsRender) {
      showAim(null);
      const sample = replay.frame();
      animating = scene.render({ ...sample, dt, stance, walk, practiceZone: practice?.drill.zone });
      updateRollingAudio(sample.balls, replay.playing && sample.moving);
      dirty = false;
    } else updateRollingAudio([], false);
    requestAnimationFrame(frame);
    return;
  }
  const shooting = game.inShot;
  const player = game.match.turn;
  const wasBreak = game.match.isBreak;
  const shotDt = manualImpactTime === null ? dt : Math.max(0, (now - manualImpactTime) / 1000);
  if (manualImpactTime !== null && now >= manualImpactTime) manualImpactTime = null;
  const finished = game.tick(shotDt);
  let draw = null;
  const manual = hold?.gesture?.active ? hold.gesture : null;
  if (hold && !manual) {
    const power = chargePower(now);
    showCharge(power);
    draw = chargeDraw(now, power);
    if (hold.draw !== draw) dirty = true;
    hold.draw = draw;
  }
  if (finished) {
    if (!practice) {
      const seat = room ? room.seat : matchup === 'computer' ? 0 : null;
      impactAudio.feedback(shotFeedback(game.match, player, seat));
    }
    if (room) syncRoom();
    else if (practice) recordPracticeShot();
    else if (game.match.winner !== null) wins[matchup][game.match.mode][game.match.winner]++;
    else if (!isComputerTurn()) setPower(playerPowers[game.match.turn]);
    if (wasBreak || player !== game.match.turn) setSpin(0, 0);
    if (elevationPicker.value !== '0') setElevation(0);
  }
  const { x: cueX, z: cueZ, pocketed: cueHidden } = game.cue;
  const computerEvent = computer?.update(dt, {
    paused: dialogOpen() || document.hidden || versionUpdating,
  });
  if (computerEvent === 'aiming') {
    setPower(Math.round(computer.plannedPower * 100));
    setSpin(computer.plannedSpin?.x ?? 0, computer.plannedSpin?.y ?? 0);
  }
  if (computerEvent === 'shot') {
    setPower(Math.round(game.stroke.power * 100));
    setSpin(game.stroke.spin.x, game.stroke.spin.y);
    placement = null;
    aimLocked = false;
  }
  if (finished || computerEvent === 'shot') rememberRack();
  if (!walk && ((finished && !game.match.ballInHand && game.match.winner === null)
    || (computerEvent === 'aiming' && (cueHidden || game.cue.x !== cueX || game.cue.z !== cueZ)))) scene.easeToCue();
  if (finished || computerEvent) refresh();
  if (computer?.phase === 'aiming') dirty = true;
  if (scene && (dirty || shooting || animating || scene.needsResize || scene.needsRender || advanceGuide(aimPreview))) {
    const automated = isComputerTurn();
    const playerAiming = game.canAim && canControlShot() && !breakPlacement;
    const power = manual
      ? manual.armed && manual.speed > 0.15 ? powerFromCueSpeed(manual.speed, spin, game.match.isBreak) : hold.preset / 100
      : (hold ? chargePower(now) : presetPower) / 100;
    const pitch = automated ? computer.plannedPitch : Number(elevationPicker.value) * Math.PI / 180;
    if (playerAiming && guideMode !== 'off') updateAimPreview(power, pitch);
    else aimPreview = null;
    const aim = aimPreview?.aim;
    const prediction = aimPreview?.prediction;
    showAim(aim, prediction);
    animating = scene.render({
      balls: game.physics.balls,
      angle: game.angle,
      aim,
      prediction,
      playerAiming,
      computerAiming: automated && computer.phase === 'aiming',
      moving: game.physics.moving,
      ballInHand: isPlacingCue(),
      breakLine: game.match.isBreak,
      breakPlacement,
      spin,
      charge: draw,
      manualGap: manual?.gap,
      practiceZone: practice?.drill.zone,
      stroke: game.stroke,
      cameraAnchor: game.cameraAnchor,
      pitch,
      showGuide: guideMode !== 'off',
      numberAssist: guideMode === 'enhanced',
      stance,
      walk,
      dt,
      placement,
      editingBall: practice?.editing ? selectedBall : null,
    });
    showElevation(scene.cuePitch || 0);
    dirty = false;
  }
  updateRollingAudio(game.physics.balls, game.physics.moving);
  requestAnimationFrame(frame);
}

const savedRack = loadRack();
if (savedRack) resumeRack(savedRack);
else start('nine');
const boot = byId('boot-status');
if (scene) requestAnimationFrame(now => {
  frame(now);
  boot.remove();
});
else boot.remove();

const returningSeat = roomSeat();
const invitation = normalizeRoomCode(new URL(location.href).searchParams.get('room'));
if (returningSeat && (!invitation || invitation === returningSeat.code)) {
  resumeRoom(returningSeat).then(connected => {
    if (canSwitchSession() && !room && !practice) attachRoom(connected);
  }).catch(error => {
    if ([403, 404].includes(error.status)) rememberRoomSeat(null);
    showRoomLobby(invitation ?? returningSeat.code, Number.isFinite(error.status) ? error.message : '暂时连不上房间服务器。');
  });
} else if (invitation) showRoomLobby(invitation);

if (import.meta.env.PROD) {
  offlineApp = manageOfflineApp({
    install: byId('app-install'), update: byId('app-update'), status: byId('offline-status'),
    canUpdate: () => canSwitchSession() && !practice && !room,
    beginUpdate() {
      if (!rememberRack()) return false;
      versionUpdating = true;
      layout.inert = true;
      refreshControls();
      return true;
    },
    cancelUpdate() {
      versionUpdating = false;
      layout.inert = false;
      refreshControls();
    },
  });
}
