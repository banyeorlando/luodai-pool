export function bindStrokeInput(button, { begin, current, draw, impact, release, activate }) {
  let pressedAt;
  const gestureFor = (event) => {
    const hold = current();
    return hold?.kind === 'pointer' && hold.id === event.pointerId ? hold.gesture : null;
  };

  function move(event) {
    const gesture = gestureFor(event);
    if (!gesture) return false;
    for (const point of [...(event.getCoalescedEvents?.() ?? []), event]) {
      const contact = gesture.move(point.clientY, point.timeStamp);
      if (contact) {
        impact(contact);
        return true;
      }
    }
    if (gesture.active) draw(gesture);
    return false;
  }

  button.addEventListener('pointerdown', (event) => {
    if (event.isPrimary && event.button === 0 && begin(event)) {
      pressedAt = event.timeStamp;
      button.setPointerCapture(event.pointerId);
    }
  });
  button.addEventListener('pointermove', move);
  button.addEventListener('pointerup', (event) => {
    const gesture = gestureFor(event);
    if (!gesture || move(event)) return;
    const { left, right, top, bottom } = button.getBoundingClientRect();
    const near = event.clientX >= left - 16 && event.clientX <= right + 16 &&
      event.clientY >= top - 16 && event.clientY <= bottom + 16;
    // Processing a queued release late must not turn a tap into a power shot.
    const duration = event.timeStamp - pressedAt;
    release(!gesture.active && near, duration >= 0 ? duration : undefined);
  });
  const cancel = (event) => {
    if (gestureFor(event)) release(false);
  };
  button.addEventListener('pointercancel', cancel);
  button.addEventListener('lostpointercapture', cancel);
  button.addEventListener('contextmenu', (event) => {
    if (current()) event.preventDefault();
  });
  button.addEventListener('click', (event) => {
    if (!event.pointerType && event.detail === 0) activate();
  });
}
