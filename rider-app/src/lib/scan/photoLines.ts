// Lines of text found in a photo, for the address scanner: the rider taps the lines that make up one address.
// Plain data only (no React Native), so it is tested on its own.

import { eircodesInText, findEircodes, stripEircodes } from './eircode';
import { cleanAddressText } from './address';

/** A box in the photo's own pixels (top-left corner, size). */
export type Box = { left: number; top: number; width: number; height: number };
export type PhotoLine = { id: string; text: string; box: Box };

type Frame = { boundingCenterX: number; boundingCenterY: number; width: number; height: number };
type Element = { elementText: string; elementFrame: Frame };
export type Recognized = { blocks: { lines: { lineText: string; lineFrame: Frame; elements?: Element[] }[] }[] };

// The recogniser's x/y differ between Android and iOS; the centre and size are the same on both.
const toBox = (f: Frame): Box => ({ left: f.boundingCenterX - f.width / 2, top: f.boundingCenterY - f.height / 2, width: f.width, height: f.height });

/** Every line of text worth showing (at least `min` letters or digits), in reading order: top to bottom, then left to right. */
export function photoLines(result: Recognized, min = 2): PhotoLine[] {
  const lines = result.blocks.flatMap((block) => block.lines)
    .filter((line) => (line.lineText.match(/[\p{L}\p{N}]/gu) ?? []).length >= min && line.lineFrame.width > 0 && line.lineFrame.height > 0)
    .map((line) => ({ text: line.lineText.trim(), box: toBox(line.lineFrame) }));
  return byReadingOrder(lines).map((line, i) => ({ id: String(i), ...line }));
}

/** Top to bottom; lines whose middles are within half a line height of each other count as one row, left to right. */
function byReadingOrder<T extends { box: Box }>(lines: T[]): T[] {
  return [...lines].sort((a, b) => {
    const mid = (x: Box) => x.top + x.height / 2;
    const sameRow = Math.abs(mid(a.box) - mid(b.box)) < Math.min(a.box.height, b.box.height) / 2;
    return sameRow ? a.box.left - b.box.left : mid(a.box) - mid(b.box);
  });
}

/**
 * A sheet of addresses (a manifest, a printout, a screen), one address per line: every line that is an address, in
 * reading order, with its Eircode left out ("26 Main St, Dublin 22, D22 X123" → "26 Main St, Dublin 22"). A line that was only an Eircode, or has
 * nothing left worth looking up, is dropped. The text is cleaned like a picked address (spacing, "Cl" slips).
 */
export function photoAddressLines(result: Recognized): PhotoLine[] {
  const rows = photoLines(result)
    .map((line) => ({ text: cleanAddressText(stripEircodes(line.text)), box: line.box }))
    // At least 4 letters or digits and one letter: "22" or "D8" alone are not an address.
    .filter((row) => (row.text.match(/[\p{L}\p{N}]/gu) ?? []).length >= 4 && /\p{L}/u.test(row.text));
  return rows.map((row, i) => ({ id: String(i), ...row }));
}

export type PickedAddress =
  /** The chosen lines hold exactly one Eircode: it is used, as the surest way to the door. */
  | { kind: 'eircode'; eircode: string; text: string }
  | { kind: 'address'; text: string };

/**
 * Whether tapping `id` adds a line to the address chosen so far (the next line of the same label), or belongs to a different
 * address. A line further than 0.75 of a line height from every chosen line (label lines sit tight; rows of a list have a gap) is a different address: joining them made one text
 * from two places, which the map could not find. True when nothing is chosen yet.
 */
export function continuesAddress(lines: readonly PhotoLine[], chosen: ReadonlySet<string>, id: string): boolean {
  const next = lines.find((line) => line.id === id);
  const others = lines.filter((line) => chosen.has(line.id) && line.id !== id);
  if (!next || !others.length) return true;
  return others.some((line) => {
    const gap = Math.max(next.box.top - (line.box.top + line.box.height), line.box.top - (next.box.top + next.box.height), 0);
    return gap <= 0.75 * Math.max(next.box.height, line.box.height);
  });
}

/** What the chosen lines give: the cleaned address text, or the Eircode when there is exactly one. Null if none chosen. */
export function pickAddress(lines: readonly PhotoLine[], chosen: ReadonlySet<string>): PickedAddress | null {
  const picked = byReadingOrder(lines.filter((line) => chosen.has(line.id)));
  if (!picked.length) return null;
  const raw = picked.map((line) => line.text).join('\n');
  const text = cleanAddressText(raw);
  const codes = eircodesInText(raw);
  return codes.length === 1 ? { kind: 'eircode', eircode: codes[0], text } : { kind: 'address', text };
}

/**
 * Where a photo of `image` size sits inside a `view` with `contain` fit: its scale and the offset of its top-left
 * corner, so the line boxes can be drawn over it.
 */
export function containFit(image: { width: number; height: number }, view: { width: number; height: number }) {
  const scale = Math.min(view.width / image.width, view.height / image.height);
  return { scale, left: (view.width - image.width * scale) / 2, top: (view.height - image.height * scale) / 2 };
}

/** One Eircode found in a photo, with the box around just its characters. */
export type PhotoEircode = { id: string; eircode: string; box: Box };

const union = (boxes: Box[]): Box => {
  const left = Math.min(...boxes.map((b) => b.left));
  const top = Math.min(...boxes.map((b) => b.top));
  const right = Math.max(...boxes.map((b) => b.left + b.width));
  const bottom = Math.max(...boxes.map((b) => b.top + b.height));
  return { left, top, width: right - left, height: bottom - top };
};

/**
 * Every Eircode in a photo of a sheet, once each, in reading order: the rider taps the ones to add. A code printed in
 * one piece ("P12FY70") or two ("P12 FY70") gets a box around just those words, not the whole line; the usual OCR
 * look-alikes are fixed (the same rules as the live scanner).
 */
export function photoEircodes(result: Recognized): PhotoEircode[] {
  const found = new Map<string, Box>();
  for (const line of result.blocks.flatMap((block) => block.lines)) {
    const words = (line.elements ?? []).map((e) => ({ text: e.elementText.toUpperCase().replace(/[^A-Z0-9]/g, ''), box: toBox(e.elementFrame) }))
      .filter((w) => w.text && w.box.width > 0);
    if (!words.length) {
      // No word boxes from the reader: the line's box stands in.
      for (const code of findEircodes(line.lineText)) if (!found.has(code)) found.set(code, toBox(line.lineFrame));
      continue;
    }
    for (let i = 0; i < words.length; i += 1) {
      let joined = '';
      for (let j = i; j < Math.min(words.length, i + 3); j += 1) {
        joined += words[j].text;
        if (joined.length > 8) break;
        if (joined.length < 7) continue;
        const [code] = findEircodes(joined);
        if (!code) continue;
        if (!found.has(code)) found.set(code, union(words.slice(i, j + 1).map((w) => w.box)));
        i = j;
        break;
      }
    }
  }
  return byReadingOrder([...found].map(([eircode, box]) => ({ eircode, box }))).map((item, i) => ({ id: String(i), ...item }));
}
