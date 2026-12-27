/**
 * Shared helpers for marks drawn over PDF pages (Add watermark, Add page numbers): text in the
 * built-in Helvetica font, colours, numbers and page choices. Pure: no engine or DOM.
 */
import { parseRanges } from "./pdf-pages";

/** Helvetica widths (thousandths of the font size) for the printable ASCII characters, from its AFM file (WinAnsiEncoding). */
const widths = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, // space to /
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, // 0 to ?
  1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, // @ to O
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, // P to _
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, // ` to o
  556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584, // p to ~
];

/** Helvetica's height above the baseline for capital letters, as a share of the font size. */
export const capHeight = 0.718;

/** True when the built-in font can draw `text`: printable ASCII only. Other text is drawn as a picture. */
export function isPlainText(text: string) {
  return /^[\x20-\x7e]*$/.test(text);
}

/** Width in points of `text` in Helvetica at `size` points. */
export function textWidth(text: string, size: number) {
  let total = 0;
  for (const char of text) {
    const code = char.charCodeAt(0);
    total += code >= 32 && code <= 126 ? widths[code - 32] : 556;
  }
  return total * size / 1000;
}

/** A PDF string for printable ASCII text. */
export function pdfString(text: string) {
  return `(${text.replace(/[\\()]/g, (char) => `\\${char}`)})`;
}

/** A short number for page content (at most three decimals, no trailing zeros). */
export function num(value: number) {
  if (!Number.isFinite(value)) throw new Error("A mark position is not a number.");
  const text = value.toFixed(3).replace(/\.?0+$/, "");
  return text === "-0" ? "0" : text;
}

/** "#rrggbb" as PDF fill colour values. */
export function rgb(colour: string) {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(colour);
  if (!match) throw new Error("Choose a colour.");
  return match.slice(1).map((part) => num(parseInt(part, 16) / 255)).join(" ");
}

/** Points in a millimetre. */
export const pointsPerMm = 72 / 25.4;

export type PageChoice = { pages: number[] } | { problem: string };

/**
 * The pages to mark, counted from 0: every page, or the ranges typed (like "1-3, 8-"), in page
 * order and each once.
 */
export function choosePages(text: string, total: number): PageChoice {
  if (!text.trim()) return { pages: Array.from({ length: total }, (_, page) => page) };
  const ranges = parseRanges(text, total);
  if ("problem" in ranges) return ranges;
  return { pages: [...new Set(ranges.groups.flat())].sort((a, b) => a - b).map((page) => page - 1) };
}
