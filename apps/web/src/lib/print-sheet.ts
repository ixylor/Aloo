export interface Size { width: number; height: number }
export interface Spacing { gap: number; margin: number }
export const sheetDpi = 300;
export const maxSheets = 20;

export const papers = {
  "4x6": { width: 101.6, height: 152.4 },
  "5x7": { width: 127, height: 177.8 },
  a4: { width: 210, height: 297 },
};

export function mmToPixels(mm: number) {
  return Math.round(mm * sheetDpi / 25.4);
}

export function checkPaperPixels(paper: Size) {
  const width = mmToPixels(paper.width), height = mmToPixels(paper.height);
  if (!Number.isFinite(width * height) || Math.min(width, height) < 1 ||
    Math.max(width, height) > 16_384 || width * height > 32_000_000) {
    throw new RangeError("Choose a smaller paper size.");
  }
}

export function sheetGrid(paper: Size, tile: Size, { gap, margin }: Spacing) {
  const fit = (room: number, side: number) => Math.max(0, Math.floor((room - 2 * margin + gap) / (side + gap)));
  const columns = fit(paper.width, tile.width), rows = fit(paper.height, tile.height);
  return { paper, columns, rows, capacity: columns * rows };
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
