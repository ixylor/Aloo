export interface Size { width: number; height: number }

export const sheetDpi = 300;
export const maxPeople = 20;
export const maxCopies = 200;
export const maxSheets = 20;

export const papers = {
  "4x6": { width: 101.6, height: 152.4 },
  "5x7": { width: 127, height: 177.8 },
  a4: { width: 210, height: 297 },
};

export const photoSizes = {
  passport: { width: 35, height: 45 },
  "2x2": { width: 50.8, height: 50.8 },
  stamp: { width: 20, height: 25 },
};

export function mmToPixels(mm: number) {
  return Math.round(mm * sheetDpi / 25.4);
}

interface Spacing { gap: number; margin: number }

export function sheetLayout(paper: Size, photo: Size, { gap, margin }: Spacing, maxPlaces = Infinity) {
  if (![paper.width, paper.height, photo.width, photo.height].every((n) => Number.isFinite(n) && n > 0)) {
    throw new RangeError("Enter a photo and paper size greater than zero.");
  }
  if (![gap, margin].every((n) => Number.isFinite(n) && n >= 0)) {
    throw new RangeError("Enter a distance of zero or more between photos.");
  }
  const fit = (room: number, side: number) => Math.max(0, Math.floor((room - 2 * margin + gap) / (side + gap)));
  function grid(paper: Size) {
    const columns = fit(paper.width, photo.width);
    const rows = fit(paper.height, photo.height);
    return { paper, columns, rows, capacity: columns * rows };
  }
  const upright = grid(paper);
  const turned = grid({ width: paper.height, height: paper.width });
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

export function fillSheets(counts: readonly number[], capacity: number) {
  const sheets: number[][] = [];
  if (!Number.isSafeInteger(capacity) || capacity <= 0) return sheets;
  let sheet: number[] = [];
  for (const [person, count] of counts.entries()) {
    if (!Number.isSafeInteger(count) || count < 0) throw new RangeError("Enter a whole number of copies.");
    for (let copy = 0; copy < count; copy++) {
      if (sheet.length === capacity) {
        sheets.push(sheet);
        sheet = [];
      }
      sheet.push(person);
    }
  }
  if (sheet.length) sheets.push(sheet);
  return sheets;
}

export function photoSheetLayout(paper: Size, photo: Size, spacing: Spacing, maxPlaces = maxPeople * maxCopies) {
  const layout = sheetLayout(paper, photo, spacing, maxPlaces);
  const width = mmToPixels(paper.width), height = mmToPixels(paper.height);
  if (Math.min(width, height) < 1 || Math.max(width, height) > 16_384 || width * height > 32_000_000) {
    throw new RangeError("Choose a smaller paper size.");
  }
  if (Math.min(mmToPixels(photo.width), mmToPixels(photo.height)) < 1) {
    throw new RangeError("Choose a larger photo size.");
  }
  return layout;
}
