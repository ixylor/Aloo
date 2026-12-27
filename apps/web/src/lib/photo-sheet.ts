import { checkPaperPixels, mmToPixels, sheetGrid, type Size, type Spacing } from "./print-sheet";
export { fillSheets, maxSheets, mmToPixels, papers, sheetDpi, type Size } from "./print-sheet";

export const maxPeople = 20;
export const maxCopies = 200;

export const photoSizes = {
  passport: { width: 35, height: 45 },
  "2x2": { width: 50.8, height: 50.8 },
  stamp: { width: 20, height: 25 },
};

export function sheetLayout(paper: Size, photo: Size, { gap, margin }: Spacing, maxPlaces = Infinity) {
  if (![paper.width, paper.height, photo.width, photo.height].every((n) => Number.isFinite(n) && n > 0)) {
    throw new RangeError("Enter a photo and paper size greater than zero.");
  }
  if (![gap, margin].every((n) => Number.isFinite(n) && n >= 0)) {
    throw new RangeError("Enter a distance of zero or more between photos.");
  }
  const upright = sheetGrid(paper, photo, { gap, margin });
  const turned = sheetGrid({ width: paper.height, height: paper.width }, photo, { gap, margin });
  const best = turned.capacity > upright.capacity ? turned : upright;
  const { columns, rows } = best;
  const x = (best.paper.width - columns * photo.width - (columns - 1) * gap) / 2;
  const y = (best.paper.height - rows * photo.height - (rows - 1) * gap) / 2;
  const places = Array.from({ length: Math.min(best.capacity, maxPlaces) }, (_, index) => ({
    x: x + (index % columns) * (photo.width + gap),
    y: y + Math.floor(index / columns) * (photo.height + gap),
  }));
  return { ...best, places };
}

export function photoSheetLayout(paper: Size, photo: Size, spacing: Spacing, maxPlaces = maxPeople * maxCopies) {
  const layout = sheetLayout(paper, photo, spacing, maxPlaces);
  checkPaperPixels(paper);
  if (Math.min(mmToPixels(photo.width), mmToPixels(photo.height)) < 1) {
    throw new RangeError("Choose a larger photo size.");
  }
  return layout;
}
