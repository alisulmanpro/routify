import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toCoordinate } from '../src/lib/areas';
import { lastFinished, stopId } from '../src/lib/routeStops';
import { isNight } from '../src/lib/sun';
import type { RouteStop } from '../src/lib/types';

const stop = (order: number, extra: Partial<RouteStop> = {}, delivery: object = { status: 'pending', deliveredAt: null, failedAt: null }) =>
  ({ order, legDistanceKm: 0, legDurationMin: 0, delivery, ...extra }) as RouteStop;

test('stop ids: modern follows the order until the route is started, legacy the order of adding', () => {
  const planned = [stop(1, { addedNo: 3 }), stop(2, { addedNo: 1 })];
  assert.equal(stopId(planned[0], 'modern', planned), 'A1');
  assert.equal(stopId(planned[0], 'legacy', planned), '3');
  const started = [stop(1, { loadNumber: 2, addedNo: 1 }), stop(2, { addedNo: 3 })];
  assert.equal(stopId(started[0], 'modern', started), 'A2');
  assert.equal(stopId(started[1], 'modern', started), 'B3');
});

test('the stop finished last today is the one undo takes back', () => {
  const now = new Date(2026, 11, 31, 15, 0);
  const at = (hour: number, day = 31) => new Date(2026, 11, day, hour).toISOString();
  const route = { stops: [
    stop(1, {}, { status: 'delivered', deliveredAt: at(9), failedAt: null }),
    stop(2, {}, { status: 'failed', deliveredAt: null, failedAt: at(11) }),
    stop(3, {}, { status: 'delivered', deliveredAt: at(23, 30), failedAt: null }),
    stop(4),
  ] } as never;
  assert.equal(lastFinished(route, now)?.order, 2);
});

test('sunset to sunrise: Dublin is dark at midnight and light at noon', () => {
  assert.equal(isNight(new Date('2026-12-31T00:00:00Z'), 53.35, -6.26), true);
  assert.equal(isNight(new Date('2026-12-31T12:00:00Z'), 53.35, -6.26), false);
  assert.equal(isNight(new Date('2026-06-21T20:00:00Z'), 53.35, -6.26), false);
});

test('a drawn point maps onto the visible bounds', () => {
  const bounds = { northEast: { latitude: 10, longitude: 20 }, southWest: { latitude: 0, longitude: 0 } };
  assert.deepEqual(toCoordinate(100, 50, { width: 200, height: 200 }, bounds), { latitude: 7.5, longitude: 10 });
});
