export function isAimDrag(dx, dy, mouse) {
  return Math.hypot(dx, dy) >= (mouse ? 1 : 5);
}

export function followsPointer(drag, pointerId, placing) {
  return drag ? drag.id === pointerId : placing;
}

function mouseTurn(pixels, width) {
  const distance = Math.abs(pixels);
  const transition = distance - 28;
  const t = Math.max(0, Math.min(1, transition / 64));
  // Integrate the gain ramp so an identical drag travels the same angle at any event rate.
  const fastDistance = Math.max(0, transition - 64) + 64 * (t ** 3 - t ** 4 / 2);
  const slowGain = 0.00035;
  return Math.sign(pixels) * (slowGain * distance + (Math.PI / width - slowGain) * fastDistance);
}

export function aimDragDelta(previous, current, width, { mouse, fine = false }) {
  const viewport = Math.max(400, width);
  if (fine) return (current - previous) * (mouse ? 0.00017 : 0.42 / viewport);
  if (mouse) return mouseTurn(current, viewport) - mouseTurn(previous, viewport);
  return (current - previous) * Math.PI / viewport;
}

function wheelTicks(delta, mode) {
  const ticks = delta / (mode === 1 ? 3 : mode === 2 ? 1 : 100);
  return Math.max(-3, Math.min(3, ticks));
}

export const FINE_AIM_STEP = 0.00085;

export function dialDelta(pixels) {
  return pixels / 10 * FINE_AIM_STEP;
}

export function aimWheelDelta(delta, mode) {
  return FINE_AIM_STEP * wheelTicks(delta, mode);
}

export function powerWheelDelta(delta, mode) {
  return -3 * wheelTicks(delta, mode);
}

export function bindAimDial(dial, enabled, turn) {
  let drag;
  const cancel = () => { drag = null; };
  dial.addEventListener('pointerdown', event => {
    if (event.button !== 0 || !event.isPrimary || drag || !enabled()) return;
    drag = { id: event.pointerId, x: event.clientX };
    dial.setPointerCapture(drag.id);
  });
  function move(event) {
    if (drag?.id !== event.pointerId) return;
    if (!enabled()) return cancel();
    const dx = event.clientX - drag.x;
    drag.x = event.clientX;
    if (dx) turn(dialDelta(dx), dx);
  }
  dial.addEventListener('pointermove', move);
  dial.addEventListener('pointerup', event => {
    if (drag?.id !== event.pointerId) return;
    move(event);
    cancel();
  });
  for (const type of ['pointercancel', 'lostpointercapture']) {
    dial.addEventListener(type, event => {
      if (drag?.id === event.pointerId) cancel();
    });
  }
  return cancel;
}

export function tableShortcut(event, { dialog, editing, held } = {}) {
  if (dialog || editing || held || event.repeat || event.defaultPrevented ||
      event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return null;
  return { KeyT: 'camera', KeyF: 'immersive', KeyR: 'replay' }[event.code] ?? null;
}
