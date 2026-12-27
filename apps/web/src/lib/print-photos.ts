import { cropRect, type CropRect } from "../tools/shared/crop-frame";
import { fillSheets, sheetGrid, type Size, type Spacing } from "./print-sheet";

export type PrintLayout = 1 | 2 | 4 | 6 | 9 | "size";
export interface PrintOptions extends Spacing {
  layout: PrintLayout;
  fit: "whole" | "fill";
  size?: Size;
}
export interface PrintPhoto extends Size { copies: number }
export interface PhotoPlace extends Size {
  photo: number;
  x: number;
  y: number;
  turned: boolean;
  crop: CropRect;
}

export const maxPhotos = 100;
export const maxPrintCopies = 50;
export const maxPrintPages = 50;

function swapped({ width, height }: Size): Size {
  return { width: height, height: width };
}

export function photoScale(photo: Size, box: Size) {
  return Math.min(box.width / photo.width, box.height / photo.height);
}

function validSize(size: Size) {
  return [size.width, size.height].every((side) => Number.isFinite(side) && side > 0);
}

interface Slot extends Size { x: number; y: number }
interface Slots { capacity: number; at: (index: number) => Slot }

function gridSlots(paper: Size, box: Size, columns: number, rows: number, gap: number): Slots {
  const left = (paper.width - columns * box.width - (columns - 1) * gap) / 2;
  const top = (paper.height - rows * box.height - (rows - 1) * gap) / 2;
  return {
    capacity: columns * rows,
    at: (index) => ({ ...box, x: left + (index % columns) * (box.width + gap),
      y: top + Math.floor(index / columns) * (box.height + gap) }),
  };
}

function exactSlots(paper: Size, size: Size, spacing: Spacing, copies: number): Slots {
  const { gap, margin } = spacing;
  const sideways = swapped(size);
  const upright = sheetGrid(paper, size, spacing);
  const turned = sheetGrid(paper, sideways, spacing);
  let best = turned.capacity > upright.capacity ? gridSlots(paper, sideways, turned.columns, turned.rows, gap)
    : gridSlots(paper, size, upright.columns, upright.rows, gap);
  if (!upright.capacity || !turned.capacity || best.capacity >= copies) return best;

  // Try rows and columns that mix the two orientations.
  for (const transpose of [false, true]) {
    const area = transpose ? swapped(paper) : paper;
    const first = transpose ? sideways : size;
    const second = swapped(first);
    const a = transpose ? upright.rows : upright.columns;
    const b = transpose ? turned.rows : turned.columns;
    const depth = area.height - 2 * margin + gap;
    const maxRows = transpose ? upright.columns : upright.rows;
    for (let rows = 1; rows <= maxRows; rows++) {
      const used = rows * (first.height + gap);
      const otherRows = Math.floor((depth - used) / (second.height + gap));
      const split = rows * a;
      const capacity = split + otherRows * b;
      if (otherRows <= 0 || capacity <= best.capacity) continue;
      const stackHeight = used + otherRows * (second.height + gap) - gap;
      const top = (area.height - stackHeight) / 2;
      const above = gridSlots({ width: area.width, height: used - gap }, first, a, rows, gap);
      const below = gridSlots({ width: area.width, height: stackHeight - used }, second, b, otherRows, gap);
      best = {
        capacity,
        at(index) {
          const slot = index < split ? above.at(index) : below.at(index - split);
          slot.y += top + (index < split ? 0 : used);
          return transpose ? { ...swapped(slot), x: slot.y, y: slot.x } : slot;
        },
      };
      if (capacity >= copies) return best;
    }
  }
  return best;
}

export function photoPages(photos: readonly PrintPhoto[], paper: Size, options: PrintOptions) {
  const { layout, fit, gap, margin, size } = options;
  if (!validSize(paper) || photos.some((photo) => !validSize(photo)) ||
      (layout === "size" && (!size || !validSize(size)))) {
    throw new RangeError("Enter a photo and paper size greater than zero.");
  }
  if (![gap, margin].every((value) => Number.isFinite(value) && value >= 0)) {
    throw new RangeError("Enter a distance of zero or more between photos.");
  }
  const counts = photos.map(({ copies }) => copies);
  const total = counts.reduce((sum, count) => sum + count, 0);
  if (!Number.isSafeInteger(total) || counts.some((count) => !Number.isSafeInteger(count) || count < 0)) {
    throw new RangeError("Enter a whole number of copies.");
  }
  if (paper.width > paper.height) paper = swapped(paper);
  const room = { width: paper.width - 2 * margin, height: paper.height - 2 * margin };
  if (!total || room.width <= 0 || room.height <= 0) return { paper, pages: [] };

  let slots: Slots;
  if (layout === "size" && size) {
    slots = exactSlots(paper, size, options, total);
  } else {
    if (layout === "size") throw new RangeError("Choose a photo size.");
    let best = -1;
    slots = gridSlots(paper, { width: 0, height: 0 }, 0, 0, gap);
    for (let across = 1; across <= layout; across++) {
      if (layout % across) continue;
      const down = layout / across;
      const candidate = {
        width: (room.width - (across - 1) * gap) / across,
        height: (room.height - (down - 1) * gap) / down,
      };
      if (!validSize(candidate)) continue;
      const score = photos.reduce((total, photo) => {
        const scale = Math.max(photoScale(photo, candidate), photoScale(swapped(photo), candidate));
        return total + scale ** 2 * photo.width * photo.height * photo.copies;
      }, 0);
      if (score <= best) continue;
      best = score;
      slots = gridSlots(paper, candidate, across, down, gap);
    }
  }

  const pages = fillSheets(counts, slots.capacity).map((page) => page.map((photo, index): PhotoPlace => {
    const box = slots.at(index);
    const source = photos[photo];
    const sideways = swapped(source);
    const turned = photoScale(sideways, box) > photoScale(source, box);
    const oriented = turned ? sideways : source;
    const scale = photoScale(oriented, box);
    const { width, height } = fit === "fill" || layout === "size" ? box
      : { width: oriented.width * scale, height: oriented.height * scale };
    return {
      photo, width, height, turned,
      x: box.x + (box.width - width) / 2,
      y: box.y + (box.height - height) / 2,
      crop: fit === "whole" ? { x: 0, y: 0, width: source.width, height: source.height }
        : cropRect(source.width, source.height, turned ? swapped(box) : box, { x: 0.5, y: 0.5 }),
    };
  }));
  return { paper, pages };
}
