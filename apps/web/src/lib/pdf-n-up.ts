/**
 * Pages per sheet (n-up): where each page goes on A4 or Letter sheets, for cheaper printing.
 * Sizes are in points; the sheet turns sideways when the pages fit bigger that way.
 */
import type { SheetLayout, SheetPlace } from "../../../../engines/pdfedit/js/pdfedit";

export const perSheetChoices = [2, 4, 6, 8, 9, 16] as const;
export type PerSheet = typeof perSheetChoices[number];

export const papers = {
  a4: { name: "A4", width: 595.276, height: 841.89 },
  letter: { name: "Letter", width: 612, height: 792 },
} as const;
export type Paper = keyof typeof papers;

/** Across: left to right, then the next row. Down: top to bottom, then the next column. */
export type Order = "across" | "down";

export interface NUpOptions {
  perSheet: PerSheet;
  paper: Paper;
  order: Order;
  /** Space around the sheet's edge and between pages, in points. */
  margin: number;
  /** A thin line around each page. */
  border: boolean;
}

interface Size { width: number; height: number }

/** Width of the line around each page, in points. */
export const borderWidth = 0.5;
/** Most space around and between pages, in points (about 20 mm). */
export const maxMargin = 57;

/** Columns and rows on each side of a sheet for `perSheet` pages: two ways to lay them out. */
function grids(perSheet: PerSheet): [number, number][] {
  const near = { 2: [1, 2], 4: [2, 2], 6: [2, 3], 8: [2, 4], 9: [3, 3], 16: [4, 4] }[perSheet] as [number, number];
  return near[0] === near[1] ? [near] : [near, [near[1], near[0]]];
}

/** How big a page of `page` size can be drawn in each cell. */
function cellFit(sheet: Size, columns: number, rows: number, margin: number, page: Size) {
  const cellWidth = (sheet.width - margin * (columns + 1)) / columns;
  const cellHeight = (sheet.height - margin * (rows + 1)) / rows;
  if (cellWidth <= 1 || cellHeight <= 1) return { cellWidth, cellHeight, scale: 0 };
  return { cellWidth, cellHeight, scale: Math.min(cellWidth / page.width, cellHeight / page.height) };
}

/**
 * The sheet (upright or sideways) and grid that show a page of `page` size biggest. Upright wins
 * a tie.
 */
export function chooseGrid(perSheet: PerSheet, paper: Paper, margin: number, page: Size) {
  const { width, height } = papers[paper];
  let best: { sheet: Size; columns: number; rows: number; landscape: boolean; scale: number } | undefined;
  for (const landscape of [false, true]) {
    const sheet = landscape ? { width: height, height: width } : { width, height };
    for (const [columns, rows] of grids(perSheet)) {
      const { scale } = cellFit(sheet, columns, rows, margin, page);
      if (!best || scale > best.scale + 1e-9) best = { sheet, columns, rows, landscape, scale };
    }
  }
  return best!;
}

/** A problem with the options in plain words, or "". */
export function checkNUpOptions(options: NUpOptions) {
  if (!perSheetChoices.includes(options.perSheet)) return "Choose how many pages go on each sheet.";
  if (!(options.paper in papers)) return "Choose A4 or Letter paper.";
  if (options.order !== "across" && options.order !== "down") return "Choose the order of the pages.";
  if (!(options.margin >= 0 && options.margin <= maxMargin)) return "Choose a margin from 0 to 20 mm.";
  return "";
}

/** Where every page goes: `sizes` are the pages as shown; the first page's shape picks the grid. */
export function sheetLayout(sizes: Size[], options: NUpOptions): SheetLayout & { columns: number; rows: number; landscape: boolean } {
  const problem = checkNUpOptions(options);
  if (problem) throw new Error(problem);
  if (!sizes.length) throw new Error("This PDF has no pages.");
  const { sheet, columns, rows, landscape } = chooseGrid(options.perSheet, options.paper, options.margin, sizes[0]);
  const { cellWidth, cellHeight } = cellFit(sheet, columns, rows, options.margin, sizes[0]);
  const places: SheetPlace[] = sizes.map((_, page) => {
    const slot = page % options.perSheet;
    const column = options.order === "across" ? slot % columns : Math.floor(slot / rows);
    const row = options.order === "across" ? Math.floor(slot / columns) : slot % rows;
    return {
      sheet: Math.floor(page / options.perSheet), page,
      x: options.margin + column * (cellWidth + options.margin),
      y: sheet.height - (row + 1) * (cellHeight + options.margin),
      width: cellWidth, height: cellHeight,
    };
  });
  return {
    sheetWidth: sheet.width, sheetHeight: sheet.height, sheets: Math.ceil(sizes.length / options.perSheet), places,
    border: options.border ? borderWidth : 0, columns, rows, landscape,
  };
}
