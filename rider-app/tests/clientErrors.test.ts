import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildClientErrorReport, scrubClientText } from '../src/lib/clientErrorReport';

test('removes emails, phones, addresses, tokens and URL query strings', () => {
  const text = [
    'Crash for jane.doe@example.com at +353 87 123 4567',
    '12 Main Street, Dublin 1',
    'token=abc123secret',
    'GET https://api.example.com/x?q=private#top',
  ].join('\n');
  const clean = scrubClientText(text, 2000) ?? '';
  assert.equal(clean.includes('jane.doe'), false);
  assert.equal(clean.includes('1234567'), false);
  assert.equal(clean.includes('Main Street'), false);
  assert.equal(clean.includes('abc123secret'), false);
  assert.equal(clean.includes('?q=private'), false);
  assert.match(clean, /\[email\]/);
  assert.match(clean, /\[phone\]/);
  assert.match(clean, /\[address\]/);
  assert.match(clean, /\[redacted\]/);
});

test('truncates and drops empty values', () => {
  assert.equal(scrubClientText('abcdefghijklmnopqrst', 10), 'abcdefghij');
  assert.equal(scrubClientText('   ', 10), undefined);
  assert.equal(scrubClientText(null, 10), undefined);
});

test('the report body has only the fields the API accepts and defaults the message', () => {
  const report = buildClientErrorReport({
    kind: 'render_crash',
    message: '   ',
    stack: 'Error: boom\n  at screen.tsx:1:1',
    screen: '/dashboard',
    appVersion: '1.0.0',
    platform: 'android',
    osVersion: '15',
    updateId: 'abc',
  });
  assert.deepEqual(Object.keys(report).sort(), ['appVersion', 'kind', 'message', 'osVersion', 'platform', 'screen', 'source', 'stack', 'updateId']);
  assert.equal(report.source, 'rider_app');
  assert.equal(report.kind, 'render_crash');
  assert.equal(report.message, 'Unknown client error');
  assert.equal(report.screen, '/dashboard');
});

test('a manual report keeps its text but still scrubs secrets', () => {
  const report = buildClientErrorReport({ kind: 'manual', message: 'Payment failed for a@b.com, token=xyz12345', screen: 'Account' });
  assert.equal(report.kind, 'manual');
  assert.equal(report.message.includes('a@b.com'), false);
  assert.equal(report.message.includes('xyz12345'), false);
  assert.match(report.message, /\[email\]/);
});
