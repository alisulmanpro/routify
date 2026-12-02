import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizePath, ReportThrottle, scrubBreadcrumb, stripQuery } from '../src/lib/monitoringCore';

test('ids and query strings never reach Sentry', () => {
  assert.equal(normalizePath('/deliveries/8d1f2a3b-4c5d-4e6f-8a9b-0c1d2e3f4a5b/events'), '/deliveries/:id/events');
  assert.equal(normalizePath('/routes/12345?date=2026-12-02'), '/routes/:id');
  assert.equal(normalizePath('/v2/rider/home?date=2026-12-02'), '/v2/rider/home');
  assert.equal(normalizePath('/auth/me'), '/auth/me');
  assert.equal(normalizePath('/files/clx9abcdefghijklmnopqrstu'), '/files/:id', 'long cuid-style ids');
});

test('one report per key per window, then again after the window', () => {
  const t = new ReportThrottle(600_000);
  assert.equal(t.allow('GET /routes', 0), true);
  assert.equal(t.allow('GET /routes', 1_000), false);
  assert.equal(t.allow('GET /deliveries', 1_000), true, 'another route is separate');
  assert.equal(t.allow('GET /routes', 600_000), true);
});

test('fetch and xhr breadcrumbs lose their query string; others are untouched', () => {
  assert.equal(stripQuery('https://api.example.com/api/v1/x?q=1'), 'https://api.example.com/api/v1/x');
  const fetchCrumb = { category: 'fetch', data: { url: 'https://api.example.com/a?date=2026-12-02', status_code: 200 } };
  assert.deepEqual(scrubBreadcrumb(fetchCrumb), { category: 'fetch', data: { url: 'https://api.example.com/a', status_code: 200 } });
  assert.equal(fetchCrumb.data.url, 'https://api.example.com/a?date=2026-12-02', 'the original is not changed');
  const other = { category: 'navigation', data: { url: 'x?y' } };
  assert.equal(scrubBreadcrumb(other), other);
});
