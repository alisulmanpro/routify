import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergePhotoStops, photoStops } from '../src/lib/scan/photoStops';

/** [text, left, top, width, height] as the text reader gives them. Made-up addresses, in the layout of a route app. */
type Row = [string, number, number, number, number];
const page = (rows: Row[]) => ({
  blocks: rows.map(([lineText, left, top, width, height]) => ({ lines: [{ lineText, lineFrame: { boundingCenterX: left + width / 2, boundingCenterY: top + height / 2, width, height } }] })),
});

test('a route app screenshot: street, town and Eircode are one stop, with the note under it', () => {
  const stops = photoStops(page([
    ['Finish 15:10 • 40 stops • 20 km', 35, 7, 376, 26],
    ['36', 52, 113, 42, 33], ['29 Example Park Road', 146, 111, 389, 36], ['ID 28', 865, 119, 71, 35],
    ['13:00', 32, 164, 80, 34], ['Exampletown, Dublin 22, D22 X123', 147, 162, 441, 28],
    ['日 28/28', 146, 213, 129, 40],
    ['37', 53, 329, 40, 34], ['12 Sample Downs', 148, 331, 386, 30], ['ID 3', 865, 336, 72, 35],
    ['13:02', 33, 381, 80, 34], ['Exampletown, Dublin 22, D22 X456', 148, 380, 441, 29],
    ['3', 160, 431, 30, 36],
  ]));
  assert.deepEqual(stops, [
    { address: '29 Example Park Road, Exampletown, Dublin 22, D22 X123', note: '28/28' },
    { address: '12 Sample Downs, Exampletown, Dublin 22, D22 X456', note: '3' },
  ]);
});

test('an Eircode-first row keeps its note, also below a separate county line', () => {
  const stops = photoStops(page([
    ['08', 52, 119, 44, 33], ['D22 X123, Exampletown, Dublin', 145, 118, 479, 35], ['11:59', 37, 172, 70, 32], ['80 on back', 146, 191, 194, 36],
    ['09', 52, 416, 40, 34], ['Exampletown, D22 X456, Dublin', 153, 415, 512, 33], ['11:56', 40, 470, 73, 32], ['County Dublin', 151, 465, 206, 33], ['15', 151, 520, 82, 39],
  ]));
  assert.deepEqual(stops.map((s) => s.note), ['80 on back', '15']);
  assert.ok(stops[0].address.endsWith('D22 X123') && stops[1].address.endsWith('D22 X456'));
});

test('a plain list without Eircodes gives one stop per street; menus and headings are left out', () => {
  const stops = photoStops(page([
    ['My deliveries', 40, 10, 300, 40], ['Settings', 700, 10, 120, 40],
    ['1 Example Street, Dublin 8', 40, 120, 400, 30], ['2 Sample Road, Dublin 8', 40, 155, 400, 30],
  ]));
  assert.deepEqual(stops.map((s) => s.address), ['1 Example Street, Dublin 8', '2 Sample Road, Dublin 8']);
  assert.deepEqual(photoStops(page([['Good morning', 40, 10, 300, 40]])), []);
});

test('overlapping screenshots list a stop once, but two parcels with different notes stay two', () => {
  const a = { address: '1 Example Street, D08 X123', note: '4' };
  assert.deepEqual(mergePhotoStops([[a], [{ ...a, address: '1 Example Street,D08 X123' }, { ...a, note: '5' }]]), [a, { ...a, note: '5' }]);
});
