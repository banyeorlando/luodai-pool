import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRackStorage } from '../src/rack-storage.js';

function memory() {
  const values = new Map();
  return {
    setItem(key, value) { values.set(key, value); },
    getItem(key) { return values.get(key) ?? null; },
  };
}

test('a stale window can save its own rack without overwriting the active device rack', () => {
  const device = memory();
  const firstTab = memory();
  const otherTab = memory();
  const storageAt = tab => createRackStorage('rack', () => device, () => tab);
  const first = storageAt(firstTab);
  first.load(value => value);
  first.save('first rack', true);
  const other = storageAt(otherTab);
  assert.equal(other.load(value => value), 'first rack');
  other.save('new stroke', true);
  other.save('new stroke settled');
  first.save('old rack leaving page');
  assert.equal(device.getItem('rack'), 'new stroke settled');
  assert.equal(storageAt(firstTab).load(value => value), 'old rack leaving page');
  assert.equal(storageAt(memory()).load(value => value), 'new stroke settled');
});

test('a malformed tab snapshot can fall back to a valid older device save', () => {
  const device = memory();
  const tab = memory();
  device.setItem('rack', '{"valid":true}');
  tab.setItem('rack', 'bad-json');
  const restore = value => {
    try { return JSON.parse(value); } catch { return null; }
  };
  const local = createRackStorage('rack', () => device, () => tab);
  assert.deepEqual(local.load(restore), { valid: true });
  const blocked = () => { throw new Error('storage restricted'); };
  assert.equal(createRackStorage('rack', blocked, blocked).save('data'), false);
});
