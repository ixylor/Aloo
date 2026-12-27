/**
 * Crop PDF: the part of each page to keep, as margins cut off each side of the page as it is
 * shown (in points), and the box drawn on the preview. Pure: no engine or DOM.
 */
import type { CropBox } from "../../../../engines/pdfedit/js/pdfedit";
import { pointsPerMm } from "./pdf-stamp";

export interface Margins { top: number; right: number; bottom: number; left: number }
/** A box on the page as shown, in points from its top left corner. */
export interface Box { x0: number; y0: number; x1: number; y1: number }
export interface Size { width: number; height: number }

/** The smallest side a cropped page may have, in points (about 6 mm). */
export const minCropSide = 18;

export const noMargins: Margins = { top: 0, right: 0, bottom: 0, left: 0 };

export const toMm = (points: number) => Math.round(points / pointsPerMm * 10) / 10;
export const fromMm = (mm: number) => mm * pointsPerMm;

/** The box that the margins leave on a page. */
export function boxOf(margins: Margins, size: Size): Box {
  return { x0: margins.left, y0: margins.top, x1: size.width - margins.right, y1: size.height - margins.bottom };
}

/** The margins around a box on a page. */
export function marginsOf(box: Box, size: Size): Margins {
  return { top: box.y0, right: size.width - box.x1, bottom: size.height - box.y1, left: box.x0 };
}

/** A box kept inside the page, corners in order, at least `minCropSide` a side (or the page, if smaller). */
export function clampBox(box: Box, size: Size): Box {
  const side = (low: number, high: number, length: number) => {
    let a = Math.max(0, Math.min(low, high)), b = Math.min(length, Math.max(low, high));
    const least = Math.min(minCropSide, length);
    if (b - a < least) {
      if (a + least <= length) b = a + least;
      else { b = length; a = length - least; }
    }
    return [a, b];
  };
  const [x0, x1] = side(box.x0, box.x1, size.width);
  const [y0, y1] = side(box.y0, box.y1, size.height);
  return { x0, y0, x1, y1 };
}

/** A box moved by (dx, dy) points, kept whole inside the page. */
export function moveBox(box: Box, dx: number, dy: number, size: Size): Box {
  const width = box.x1 - box.x0, height = box.y1 - box.y0;
  const x0 = Math.min(Math.max(0, box.x0 + dx), size.width - width);
  const y0 = Math.min(Math.max(0, box.y0 + dy), size.height - height);
  return { x0, y0, x1: x0 + width, y1: y0 + height };
}

export function checkMargins(margins: Margins) {
  return Object.values(margins).every((value) => Number.isFinite(value) && value >= 0)
    ? "" : "Margins must be 0 mm or more.";
}

/**
 * The crop boxes for the chosen pages (counted from 0): the same margins cut from each page as
 * it is shown, so pages of different sizes lose the same edges.
 */
export function cropBoxes(sizes: Size[], pages: number[], margins: Margins): { boxes: CropBox[] } | { problem: string } {
  const problem = checkMargins(margins);
  if (problem) return { problem };
  if (Object.values(margins).every((value) => value < 0.01)) return { problem: "Choose what to cut off: drag the box on the page or type the margins." };
  const boxes: CropBox[] = [];
  for (const page of pages) {
    const size = sizes[page];
    if (!size) return { problem: `Page ${page + 1} is not in this PDF.` };
    const left = margins.left, right = size.width - margins.right;
    const bottom = margins.bottom, top = size.height - margins.top;
    if (right - left < minCropSide || top - bottom < minCropSide) {
      return { problem: `The margins are too big for page ${page + 1}. Make them smaller.` };
    }
    boxes.push({ page, left, bottom, right, top });
  }
  return { boxes };
}
