import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveApiUrl } from '../src/lib/config';

test('release build: a missing address is a problem, not a localhost fallback', () => {
  assert.deepEqual(resolveApiUrl(undefined, false), { url: '', problem: 'missing' });
  assert.deepEqual(resolveApiUrl('   ', false), { url: '', problem: 'missing' });
});

test('release build: only https is accepted', () => {
  assert.deepEqual(resolveApiUrl('https://routify-server.vercel.app', false), { url: 'https://routify-server.vercel.app', problem: null });
  assert.equal(resolveApiUrl('http://routify-server.vercel.app', false).problem, 'insecure');
  assert.equal(resolveApiUrl('ftp://example.com', false).problem, 'invalid');
  assert.equal(resolveApiUrl('routify-server.vercel.app', false).problem, 'invalid');
});

test('the trailing slash is removed and spaces are trimmed', () => {
  assert.equal(resolveApiUrl(' https://api.example.com/// ', false).url, 'https://api.example.com');
});

test('development: falls back to localhost and allows http', () => {
  assert.deepEqual(resolveApiUrl(undefined, true), { url: 'http://localhost:4000', problem: null });
  assert.deepEqual(resolveApiUrl('http://192.168.1.10:4000/', true), { url: 'http://192.168.1.10:4000', problem: null });
});

test('development: a value that is not an address is still reported', () => {
  assert.equal(resolveApiUrl('not a url', true).problem, 'invalid');
});
