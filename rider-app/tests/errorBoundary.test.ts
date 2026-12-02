import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resetKeysChanged } from '../src/lib/errorBoundary';

test('the boundary resets only when a reset key changed', () => {
  const params = { id: '1' };
  assert.equal(resetKeysChanged(['Dashboard', params], ['Dashboard', params]), false);
  assert.equal(resetKeysChanged(['Dashboard', params], ['History', params]), true);
  assert.equal(resetKeysChanged(['DeliveryDetail', { id: '1' }], ['DeliveryDetail', { id: '1' }]), true, 'a new params object counts as changed');
});

test('missing or different-length key lists', () => {
  assert.equal(resetKeysChanged(undefined, undefined), false);
  assert.equal(resetKeysChanged(undefined, []), false);
  assert.equal(resetKeysChanged(['a'], undefined), true);
  assert.equal(resetKeysChanged(['a'], ['a', 'b']), true);
});

test('NaN is treated as the same value', () => {
  assert.equal(resetKeysChanged([Number.NaN], [Number.NaN]), false);
});
