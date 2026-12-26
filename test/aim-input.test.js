import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  aimDragDelta, aimWheelDelta, bindAimDial, dialDelta, followsPointer, isAimDrag, powerWheelDelta, tableShortcut,
} from '../src/aim-input.js';

test('a two-pixel mouse drag fine-tunes without jumping to the click location', () => {
  assert.equal(isAimDrag(2, 0, true), true);
  assert.equal(isAimDrag(0, 0, true), false);
  assert.equal(isAimDrag(2, 0, false), false);
  const change = aimDragDelta(0, 2, 850, { mouse: true });
  assert.ok(change > 0 && change < 0.001);
  assert.equal(aimDragDelta(2, 0, 850, { mouse: true }), -change);
});

test('large drags retain their range and angle changes are independent of pointer sampling', () => {
  const pointer = { mouse: true };
  const whole = aimDragDelta(0, 650, 850, pointer);
  const pieces = [[0, 6], [6, 18], [18, 91], [91, 650]];
  assert.ok(whole > 2);
  assert.ok(Math.abs(whole - pieces.reduce((sum, [a, b]) => sum + aimDragDelta(a, b, 850, pointer), 0)) < 1e-10);
  assert.ok(Math.abs(aimDragDelta(91, 97, 850, { mouse: true, fine: true })) < 0.003);
});

test('wheel ticks change aim in both directions and bound high-resolution wheel input', () => {
  assert.equal(aimWheelDelta(1, 1), -aimWheelDelta(-1, 1));
  assert.ok(aimWheelDelta(1, 1) > 0 && aimWheelDelta(1, 1) < 0.0015);
  assert.ok(aimWheelDelta(3000, 0) < 0.004);
  assert.equal(aimWheelDelta(0, 0), 0);
});

test('rolling up increases power, with equal steps across wheel modes and trackpads', () => {
  assert.equal(powerWheelDelta(-100, 0), 3);
  assert.equal(powerWheelDelta(3, 1), -3);
  assert.ok(Math.abs(powerWheelDelta(-10, 0) * 10 - 3) < 1e-12);
  assert.ok(powerWheelDelta(-5000, 0) <= 9);
});

test('dragging the fine dial 10 pixels turns by one fine step, backtracking cancels it', () => {
  assert.equal(dialDelta(10), aimWheelDelta(100, 0));
  assert.equal(dialDelta(-36) + dialDelta(36), 0);
  assert.ok(Math.abs(dialDelta(12) + dialDelta(8) - dialDelta(20)) < 1e-12);
});

test('fine dial follows just the captured pointer and stops on cancel or locked controls', () => {
  const dial = new EventTarget();
  let captured;
  let angle = 0;
  let locked = false;
  dial.setPointerCapture = id => { captured = id; };
  const cancel = bindAimDial(dial, () => !locked, delta => { angle += delta; });
  const send = (type, x, id = 1) => dial.dispatchEvent(Object.assign(new Event(type),
    { pointerId: id, clientX: x, button: 0, isPrimary: true }));
  send('pointerdown', 70);
  send('pointermove', 140, 2);
  send('pointermove', 80);
  assert.equal(captured, 1);
  assert.equal(angle, aimWheelDelta(100, 0));
  send('pointercancel', 80);
  send('pointermove', 50);
  send('pointerdown', 80);
  locked = true;
  send('pointermove', 60);
  locked = false;
  cancel();
  send('pointermove', 140);
  assert.equal(angle, aimWheelDelta(100, 0));
});

test('view, focus and replay keys yield to dialogs, form controls and held shots', () => {
  assert.equal(tableShortcut({ code: 'KeyT' }), 'camera');
  assert.equal(tableShortcut({ code: 'KeyF' }), 'immersive');
  assert.equal(tableShortcut({ code: 'KeyR' }), 'replay');
  for (const key of ['ctrlKey', 'metaKey', 'altKey', 'repeat', 'defaultPrevented', 'isComposing']) {
    assert.equal(tableShortcut({ code: 'KeyR', [key]: true }), null);
  }
  for (const key of ['dialog', 'editing', 'held']) {
    assert.equal(tableShortcut({ code: 'KeyT' }, { [key]: true }), null);
  }
});

test('crossing the overhead table never rotates a shot on the way to the controls', () => {
  assert.equal(followsPointer(null, 1, false), false);
  assert.equal(followsPointer(null, 1, true), true);
  assert.equal(followsPointer({ id: 1 }, 1, false), true);
  assert.equal(followsPointer({ id: 2 }, 1, false), false);
});

test('a touch crossing the five-pixel threshold corrects by less than half a degree', () => {
  const touch = { mouse: false };
  for (const width of [320,390,844]) {
    const delta = aimDragDelta(0,5,width,touch);
    assert.ok(delta>0 && delta<Math.PI/360);
    const reach = aimDragDelta(0,width,width,touch);
    assert.ok(reach>2.2);
    let split = 0;
    for (let i=0;i<width;i++) split += aimDragDelta(i,i+1,width,touch);
    assert.ok(Math.abs(reach-split) < 1e-10);
    assert.equal(aimDragDelta(width,0,width,touch), -reach);
    assert.equal(aimDragDelta(0,-width,width,touch), -reach);
    assert.ok(aimDragDelta(0,5,width,{...touch,fine:true}) < delta);
  }
});
