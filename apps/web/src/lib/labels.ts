export interface LabelSize {
  width: number;
  height: number;
  columns: number;
  rows: number;
  gapX: number;
  gapY: number;
}

export const a4 = { width: 210, height: 297 };

export const labelSizes = [
  { width: 38.1, height: 21.2, columns: 5, rows: 13, gapX: 2.5, gapY: 0 },
  { width: 48.5, height: 25.4, columns: 4, rows: 10, gapX: 0, gapY: 0 },
  { width: 63.5, height: 33.9, columns: 3, rows: 8, gapX: 2.5, gapY: 0 },
  { width: 63.5, height: 38.1, columns: 3, rows: 7, gapX: 2.5, gapY: 0 },
  { width: 99.1, height: 38.1, columns: 2, rows: 7, gapX: 2.5, gapY: 0 },
  { width: 99.1, height: 67.7, columns: 2, rows: 4, gapX: 2.5, gapY: 0 },
].map((size) => {
  const count = size.columns * size.rows;
  return { ...size, id: String(count), name: `${count} (${size.width} × ${size.height} mm)` };
});

export function splitLabels(value: string, mode: "lines" | "blocks"): string[][] {
  const labels: string[][] = [];
  let block: string[] | undefined;
  for (const raw of value.split(/\r\n?|\n/)) {
    const line = raw.trim();
    if (!line) {
      block = undefined;
    } else if (mode === "lines") {
      labels.push([line]);
    } else {
      if (!block) labels.push(block = []);
      block.push(line);
    }
  }
  return labels;
}

interface SheetOptions {
  startAt?: number;
  copies?: number;
  moveX?: number;
  moveY?: number;
}

interface LabelPosition {
  label: number;
  x: number;
  y: number;
}

export function labelSheets(count: number, size: LabelSize, options: SheetOptions): LabelPosition[][] {
  const { width, height, columns, rows, gapX, gapY } = size;
  const { startAt = 1, copies = 1, moveX = 0, moveY = 0 } = options;
  if (![width, height].every((n) => Number.isFinite(n) && n > 0))
    throw new Error("Enter a width and height greater than 0.");
  if (![columns, rows].every((n) => Number.isSafeInteger(n) && n > 0) || !Number.isSafeInteger(columns * rows))
    throw new Error("Enter whole numbers greater than 0 for Across and Down.");
  if (![gapX, gapY].every((n) => Number.isFinite(n) && n >= 0))
    throw new Error("Enter gaps of 0 or more.");

  const gridWidth = columns * width + (columns - 1) * gapX;
  const gridHeight = rows * height + (rows - 1) * gapY;
  if (gridWidth > a4.width + 1e-9 || gridHeight > a4.height + 1e-9)
    throw new Error("These labels do not fit on A4.");

  const perSheet = columns * rows;
  if (!Number.isSafeInteger(startAt) || startAt < 1 || startAt > perSheet)
    throw new Error(`Enter a label from 1 to ${perSheet}.`);
  if (!Number.isSafeInteger(copies) || copies < 1 || copies > 100)
    throw new Error("Enter 1 to 100 copies of each label.");
  if (![moveX, moveY].every((n) => Number.isFinite(n) && Math.abs(n) <= 10))
    throw new Error("Enter moves from −10 to 10 mm.");
  if (!Number.isSafeInteger(count) || count < 0)
    throw new Error("Enter a valid number of labels.");
  if (!count) return [];

  const total = count * copies;
  const firstSlot = startAt - 1;
  if (!Number.isSafeInteger(total + firstSlot) || Math.ceil((total + firstSlot) / perSheet) > 50)
    throw new Error("Print up to 50 sheets at a time. Use fewer labels or copies.");

  const left = (a4.width - gridWidth) / 2 + moveX;
  const top = (a4.height - gridHeight) / 2 + moveY;
  const sheets: LabelPosition[][] = [[]];
  let slot = firstSlot;
  for (let index = 0; index < total; index++, slot++) {
    if (slot === perSheet) {
      sheets.push([]);
      slot = 0;
    }
    sheets[sheets.length - 1].push({
      label: Math.floor(index / copies),
      x: left + (slot % columns) * (width + gapX),
      y: top + Math.floor(slot / columns) * (height + gapY),
    });
  }
  return sheets;
}
