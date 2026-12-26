import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Game } from '../src/game.js';
import { ManualStroke } from '../src/manual-stroke.js';
import { powerFromCueSpeed } from '../src/physics.js';
import { bindStrokeInput } from '../src/stroke-input.js';

class Button extends EventTarget {
  captured = null;
  setPointerCapture(id) { this.captured = id; }
  getBoundingClientRect() { return { left: 75, right: 230, top: 228, bottom: 272 }; }
}

function fixture() {
  const button = new Button();
  const game = new Game('nine');
  let held = null;
  let taps = 0;
  const durations = [];
  let cancels = 0;
  let draws = 0;
  const contacts = [];
  game.physics.onImpact = kind => contacts.push(kind);
  bindStrokeInput(button, {
    begin: event => {
      held = { kind: 'pointer', id: event.pointerId, gesture: new ManualStroke(event.clientY, event.timeStamp) };
      return true;
    },
    current: () => held,
    draw: () => { draws++; },
    impact: motion => {
      held = null;
      game.strike(powerFromCueSpeed(motion.speed, 0, true), 0, 0, motion);
    },
    release: (accepted, duration) => {
      if (accepted) durations.push(duration);
      held = null;
      if (accepted) {
        taps++;
        game.shoot(0.4);
      } else cancels++;
    },
    activate: () => { taps++; game.shoot(0.4); },
  });
  const dispatch = (type, y, timeStamp, extra = {}) => {
    const event = new Event(type, { cancelable: true });
    const attributes = { pointerId: 6, isPrimary: true, clientX: 150, clientY: y, button: 0, timeStamp, ...extra };
    Object.defineProperties(event, Object.fromEntries(Object.entries(attributes).map(([key, value]) => [key, { value }])));
    button.dispatchEvent(event);
  };
  return { button, game, dispatch, contacts, durations, counts: () => ({ taps, cancels, draws }) };
}

test('the normal button adapter consumes coalesced points, triggers the solver and ignores the same release', () => {
  const { button, game, dispatch, contacts, counts } = fixture();
  dispatch('pointerdown', 250, 0);
  dispatch('pointermove', 306, 180);
  dispatch('pointermove', 306, 600);
  dispatch('pointermove', 205, 655, { pointerId: 14 });
  assert.equal(game.inShot, false);
  dispatch('pointermove', 240, 655, {
    getCoalescedEvents: () => [{ clientY: 284, timeStamp: 620 }, { clientY: 261, timeStamp: 640 }],
  });
  assert.equal(button.captured, 6);
  assert.ok(game.stroke.motion.speed > 2);
  assert.equal(game.physics.moving, true);
  dispatch('pointerup', 240, 660);
  dispatch('click', 240, 660, { detail: 1 });
  assert.equal(counts().taps, 0);
  assert.deepEqual(contacts, ['cue']);
});

test('releasing a partial manual draw inside the tap area cancels instead of firing', () => {
  const { game, dispatch, counts } = fixture();
  dispatch('pointerdown', 250, 0);
  dispatch('pointermove', 267, 100);
  dispatch('pointerup', 267, 130);
  assert.equal(game.inShot, false);
  assert.deepEqual(counts(), { taps: 0, cancels: 1, draws: 2 });
});

test('the same button retains a tap and cancels pointer loss', () => {
  const first = fixture();
  first.dispatch('pointerdown', 250, 0);
  first.dispatch('pointerup', 251, 90);
  assert.equal(first.game.inShot, true);
  assert.equal(first.game.stroke.motion, undefined);
  const second = fixture();
  second.dispatch('pointerdown', 250, 0);
  second.dispatch('pointermove', 302, 120);
  second.dispatch('lostpointercapture', 302, 160);
  second.dispatch('pointerup', 240, 200);
  assert.equal(second.game.inShot, false);
  assert.equal(second.counts().cancels, 1);
});

test('use contact duration even if the main thread receives the release late', t => {
  for (const span of [0, 58, 125, 680]) {
    const {dispatch,durations}=fixture();
    const clock=t.mock.method(performance,'now',()=>1000);
    dispatch('pointerdown',250,990);
    dispatch('pointerdown',250,998,{pointerId:45,isPrimary:false});
    clock.mock.mockImplementation(()=>2200);
    dispatch('pointerup',250,990+span);
    assert.deepEqual(durations,[span]);
    clock.mock.restore();
  }
});
