/**
 * Add page numbers to a PDF: the label on each page ("1", "Page 1 of 9", or a Bates number such
 * as ABC000123) and the page content that draws it in the built-in Helvetica font.
 */
import type { Stamp } from "../../../../engines/pdfedit/js/pdfedit";
import { capHeight, isPlainText, num, pdfString, rgb, textWidth } from "./pdf-stamp";

export const numberSpots = ["top-left", "top", "top-right", "bottom-left", "bottom", "bottom-right"] as const;
export type NumberSpot = typeof numberSpots[number];

/** "1", "Page 1", "1 of N", "Page 1 of N". */
export const numberFormats = ["n", "page-n", "n-of-total", "page-n-of-total"] as const;
export type NumberFormat = typeof numberFormats[number];

export const numberLimits = {
  maxStart: 999_999_999, minSize: 6, maxSize: 72, maxMargin: 144, maxDigits: 12, maxPrefix: 20,
} as const;

export interface PageNumberOptions {
  spot: NumberSpot;
  format: NumberFormat;
  /** The number on the first numbered page. */
  start: number;
  /** Text size and distance from the page edges, in points. */
  size: number;
  margin: number;
  /** Leave page 1 of the PDF (a cover) without a number. */
  skipFirst: boolean;
  colour?: string;
  /** Bates numbering: the prefix, then the number with zeros in front to `digits` digits. */
  bates?: { prefix: string; digits: number };
}

/** A problem with the options in plain words, or "". */
export function checkNumberOptions(options: PageNumberOptions) {
  if (!numberSpots.includes(options.spot) || !numberFormats.includes(options.format)) return "Choose where the numbers go.";
  if (!Number.isInteger(options.start) || options.start < 0 || options.start > numberLimits.maxStart) {
    return "The first number must be a whole number from 0.";
  }
  if (!(options.size >= numberLimits.minSize && options.size <= numberLimits.maxSize)) {
    return `Choose a text size from ${numberLimits.minSize} to ${numberLimits.maxSize}.`;
  }
  if (!(options.margin >= 0 && options.margin <= numberLimits.maxMargin)) return "Choose a smaller distance from the edge.";
  if (options.bates) {
    const { prefix, digits } = options.bates;
    if (!isPlainText(prefix) || prefix.length > numberLimits.maxPrefix) {
      return `Use up to ${numberLimits.maxPrefix} English letters, digits or simple symbols before the number.`;
    }
    if (!Number.isInteger(digits) || digits < 1 || digits > numberLimits.maxDigits) {
      return `Choose from 1 to ${numberLimits.maxDigits} digits.`;
    }
  }
  return "";
}

/** The label on each numbered page among `pages` (counted from 0, in order). */
export function numberLabels(pages: number[], options: PageNumberOptions) {
  const numbered = options.skipFirst ? pages.filter((page) => page !== 0) : pages;
  const last = options.start + numbered.length - 1;
  return numbered.map((page, index) => {
    const value = options.start + index;
    if (options.bates) return { page, label: options.bates.prefix + String(value).padStart(options.bates.digits, "0") };
    const label = {
      "n": `${value}`, "page-n": `Page ${value}`, "n-of-total": `${value} of ${last}`, "page-n-of-total": `Page ${value} of ${last}`,
    }[options.format];
    return { page, label };
  });
}

/** Page content that draws `label` on a page of `width` x `height` points (as shown). */
export function numberContent(page: { width: number; height: number }, label: string, options: PageNumberOptions) {
  const size = options.size;
  const width = textWidth(label, size);
  const margin = Math.min(options.margin, Math.max(0, (page.width - width) / 2), Math.max(0, (page.height - size) / 2));
  const x = options.spot.endsWith("left") ? margin
    : options.spot.endsWith("right") ? page.width - margin - width
    : (page.width - width) / 2;
  const y = options.spot.startsWith("top") ? page.height - margin - size * capHeight : margin;
  return `BT /AllooF ${num(size)} Tf ${rgb(options.colour ?? "#000000")} rg ${num(x)} ${num(y)} Td ${pdfString(label)} Tj ET`;
}

/** The stamp for the chosen pages (counted from 0), with page sizes as shown. */
export function pageNumberStamp(sizes: { width: number; height: number }[], pages: number[], options: PageNumberOptions): Stamp {
  const problem = checkNumberOptions(options);
  if (problem) throw new Error(problem);
  const labels = numberLabels(pages, options);
  if (!labels.length) throw new Error("No pages are left to number. Choose more pages.");
  return { pages: labels.map(({ page, label }) => ({ page, content: numberContent(sizes[page], label, options) })) };
}
