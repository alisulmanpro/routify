import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isTechnical, riderMessage } from '../src/lib/userErrors';

test('messages the server wrote for riders are shown as they are', () => {
  const message = 'You have used all your stops for this month.';
  assert.equal(riderMessage(403, { code: 'PLAN_LIMIT', message }), message);
});

test('developer texts never reach the rider', () => {
  const cases: [number, string, string][] = [
    [400, 'VALIDATION_ERROR', 'Validation failed'], [500, 'INTERNAL_ERROR', 'Internal server error'], [502, 'HTTP_502', 'Request failed (502)'],
    [401, 'INVALID_TOKEN', 'Token signature is invalid'], [400, 'BAD_REQUEST', 'Request body is not valid JSON'], [404, 'NOT_FOUND', 'Resource not found: /api/x'],
    [409, 'IDEMPOTENCY_KEY_REUSED', 'Idempotency-Key was used with a different payload'],
  ];
  for (const [status, code, message] of cases) {
    const text = riderMessage(status, { code, message });
    assert.notEqual(text, message);
    assert.ok(!isTechnical(text), text);
  }
});

test('a validation error names the field in the rider\'s words, or keeps a rule the server worded itself', () => {
  const of = (path: string, message: string) => riderMessage(400, { code: 'VALIDATION_ERROR', message: 'Validation failed', details: [{ path, message }] });
  assert.equal(of('items.3.address.raw', 'String should have at least 5 characters'), 'Check the address and try again.');
  assert.equal(of('confirmPassword', 'Passwords do not match'), 'Passwords do not match.');
});
