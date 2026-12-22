import assert from 'node:assert/strict';
import { test } from 'node:test';
import { areaHistoryKey, parseAreaHistory, rememberAreas, samePoint } from '../src/lib/areaHistory';
import type { ServiceArea } from '../src/lib/types';

const area = (city: string, countryCode = 'IE', latitude = 53): ServiceArea => ({
  city, country: countryCode, countryCode, latitude, longitude: -6, source: 'manual', confirmedAt: null,
});

test('switching from Dublin to current GPS preserves Dublin and allows switching back', () => {
  const dublin = area('Dublin 22');
  const narowal = area('Narowal', 'PK', 32);
  const history = rememberAreas([], narowal, dublin);
  assert.deepEqual(parseAreaHistory(JSON.stringify(history)), [narowal, dublin]);
  assert.deepEqual(rememberAreas(history, dublin, narowal), [dublin, narowal]);
});

test('history deduplicates cities within countries, refreshes coordinates and is rider scoped', () => {
  assert.deepEqual(rememberAreas([area('Dublin')], area(' DUBLIN ', 'IE', 54)), [area(' DUBLIN ', 'IE', 54)]);
  assert.equal(rememberAreas([area('Dublin')], area('Dublin', 'US')).length, 2);
  assert.notEqual(areaHistoryKey('a'), areaHistoryKey('b'));
});

test('invalid history is ignored and identical points can be recognised', () => {
  assert.deepEqual(parseAreaHistory('invalid'), []);
  assert.deepEqual(parseAreaHistory(JSON.stringify([area('Bad', 'IE', 100), null])), []);
  assert.equal(samePoint(area('Dublin'), area('Dublin')), true);
  assert.equal(samePoint(area('Dublin'), null), false);
});
