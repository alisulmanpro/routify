// Stops in a screenshot or photo of a list (another route app, a message, a spreadsheet), for Import. The text reader gives
// loose lines with boxes; this puts the lines of one stop back together: its street, town, Eircode and the note under it.
// Plain data only (no React Native), so it is tested on its own. The rider checks the result before anything is added.

import { eircodesInText, stripEircodes } from './eircode';
import { cleanAddressText, houseNumber, streetType } from './address';
import { photoLines, type Box, type PhotoLine, type Recognized } from './photoLines';

export type PhotoStop = { address: string; note: string };

// Not part of any stop: times, "ID 12" badges, row numbers, percentages, and a route's summary ("Finish 15:10 • 40 stops • 20 km").
const NOISE = /^(?:\d{1,2}[:.]\d{2}(?:\s?[ap]m)?|id[\s:#]*\d+|\d{1,3}\s?%|.*\b\d+\s+stops?\b.*|(?:approx\.?\s*)?\d+(?:\.\d+)?\s?(?:km|mi|min|h)\b.*)$/i;
/** A time in front of, or an ID badge behind, the text when the reader took the whole row as one line. */
const trimRow = (text: string) => text.replace(/^\d{1,2}:\d{2}\s+/, '').replace(/\s+ID\s?\d+$/i, '').trim();

const bottom = (box: Box) => box.top + box.height;
const gapBetween = (above: Box, below: Box) => below.top - bottom(above);
const height = (a: Box, b: Box) => Math.max(a.height, b.height);
/** Lines of one stop sit tight under each other; the next stop starts after a clear gap. */
const isTight = (above: Box, below: Box) => gapBetween(above, below) <= 0.9 * height(above, below);
const leftAligned = (a: Box, b: Box) => Math.abs(a.left - b.left) <= 1.5 * height(a, b);

const hasStreet = (text: string) => !!houseNumber(text) && !!streetType(text);
const TOWN = /,|\b(?:dublin|co\.?|county|ireland|cork|galway|limerick|waterford)\b/i;

/** The text of a note line without the icon in front of it, which the reader may take for a symbol or a foreign letter. */
const noteText = (text: string) => text.replace(/^[^\p{Script=Latin}\p{N}]+/u, '').trim();

/**
 * Every stop in the picture, top to bottom. A line with an Eircode is a stop; a street line right above it belongs to it.
 * Lines without an Eircode are a stop when together they have a house number and a street. A short line left under a stop is
 * its note. Anything else (menus, buttons, headings) is left out.
 */
export function photoStops(result: Recognized): PhotoStop[] {
  // From one character: a note can be a single digit ("3").
  const lines = photoLines(result, 1).map((line) => ({ ...line, text: trimRow(line.text) })).filter((line) => line.text && !NOISE.test(line.text));
  const blocks = toBlocks(lines);
  const stops: { address: string; note: string; box: Box }[] = [];
  for (const block of blocks) {
    const box = block[block.length - 1].box;
    const address = addressOf(block);
    if (address) { stops.push({ address, note: '', box }); continue; }
    const owner = stops[stops.length - 1];
    if (!owner || owner.note) continue;
    const note = noteText(block.map((line) => line.text).join(' '));
    const near = gapBetween(owner.box, block[0].box) <= 1.6 * height(owner.box, block[0].box);
    const indent = block[0].box.left - owner.box.left;
    const under = indent >= -height(owner.box, box) && indent <= 4 * height(owner.box, box);
    // The town under an Eircode title is address, not a note.
    if (note && near && under && !TOWN.test(note)) owner.note = note;
  }
  return stops.map(({ address, note }) => ({ address, note }));
}

/** Lines that belong together. A line is added to the block above it only while it can still be the same address. */
function toBlocks(lines: PhotoLine[]): PhotoLine[][] {
  const blocks: PhotoLine[][] = [];
  for (const line of lines) {
    const block = blocks.find((b) => {
      const last = b[b.length - 1];
      return last.box.top < line.box.top && isTight(last.box, line.box) && leftAligned(last.box, line.box) && continues(b, line);
    });
    if (block) block.push(line); else blocks.push([line]);
  }
  return blocks;
}

function continues(block: PhotoLine[], line: PhotoLine): boolean {
  // After an Eircode the address is complete, except for one more line with the town or county.
  const text = block.map((l) => l.text).join('\n');
  if (eircodesInText(text).length) return block.length === 1 && !eircodesInText(line.text).length && !hasStreet(line.text) && TOWN.test(line.text);
  // A second street starts the next address of a dense list.
  if (hasStreet(line.text) && hasStreet(text)) return false;
  // A line that opens with its Eircode ("D22 X123, Exampletown") is a stop of its own, unless the code is all there is.
  const [code] = eircodesInText(line.text);
  if (code && stripEircodes(line.text) && line.text.toUpperCase().replace(/[^A-Z0-9]/g, '').startsWith(code.replace(' ', ''))) return false;
  return true;
}

function addressOf(block: PhotoLine[]): string | null {
  const text = block.map((line) => line.text).join('\n');
  const [code] = eircodesInText(text);
  if (!code) return hasStreet(cleanAddressText(text)) ? cleanAddressText(text) : null;
  const street = cleanAddressText(block.map((line) => stripEircodes(line.text)).filter(Boolean).join('\n'));
  return street ? `${street.replace(/,(?=\S)/g, ', ')}, ${code}` : code;
}

/** The stops of several pictures in one list. Screenshots taken while scrolling overlap: the same stop is listed once. */
export function mergePhotoStops(pages: readonly (readonly PhotoStop[])[]): PhotoStop[] {
  const seen = new Set<string>();
  return pages.flat().filter((stop) => {
    const key = `${stop.address}|${stop.note}`.toLowerCase().replace(/[^a-z0-9|]+/g, '');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
