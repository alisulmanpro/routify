import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detailsProblem, onlyCodeDigits, passwordProblem, stepAfterDetails, stepBefore } from '../src/lib/signupFlow';

test('after name + email the code page opens only when a code was sent', () => {
  assert.equal(stepAfterDetails({ verificationRequired: true, sent: true, expiresInMinutes: 15 }), 'code');
  assert.equal(stepAfterDetails({ verificationRequired: false }), 'password');
});

test('Back goes to the page before, and skips the code page when there was none', () => {
  assert.equal(stepBefore('details', true), null);
  assert.equal(stepBefore('code', true), 'details');
  assert.equal(stepBefore('password', true), 'code');
  assert.equal(stepBefore('password', false), 'details');
});

test('a code is digits only and six long, however it was pasted', () => {
  assert.equal(onlyCodeDigits('123456'), '123456');
  assert.equal(onlyCodeDigits('123 456'), '123456');
  assert.equal(onlyCodeDigits('Code: 654-321'), '654321');
  assert.equal(onlyCodeDigits('1234567890'), '123456');
  assert.equal(onlyCodeDigits('abc'), '');
});

test('name and email are checked before a code is requested', () => {
  assert.equal(detailsProblem('Seán Murphy', 'sean@example.ie'), null);
  assert.equal(detailsProblem('  Al  ', ' al@example.ie '), null);
  assert.match(detailsProblem('A', 'a@example.ie') ?? '', /full name/);
  assert.match(detailsProblem('   ', 'a@example.ie') ?? '', /full name/);
  assert.match(detailsProblem('Seán Murphy', 'sean@') ?? '', /valid email/);
  assert.match(detailsProblem('Seán Murphy', 'sean example.ie') ?? '', /valid email/);
});

test('the password page asks for the minimum length first, then for the two to match', () => {
  assert.equal(passwordProblem('longenough1', 'longenough1', 8), null);
  assert.match(passwordProblem('short', 'short', 8) ?? '', /at least 8 characters/);
  assert.match(passwordProblem('longenough1', 'longenough2', 8) ?? '', /do not match/);
  // Spaces count: the password is sent exactly as typed.
  assert.equal(passwordProblem('  long enough  ', '  long enough  ', 8), null);
});
