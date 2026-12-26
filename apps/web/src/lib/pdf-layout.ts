/** Pure helpers for Images to PDF: page sizes, picture placement and the file name. */

export type PageSize = "fit" | "a4" | "letter";
export type PageTurn = "auto" | "portrait" | "landscape";
export type Margin = "none" | "small" | "big";

export interface PageOptions {
  size: PageSize;
  turn: PageTurn;
  margin: Margin;
}

/** Paper sizes in points (1/72 inch), portrait. */
export const paperSizes = { a4: [595.28, 841.89], letter: [612, 792] } as const;
/** Margins in points: none, about 6 mm, about 19 mm. */
export const marginPoints: Record<Margin, number> = { none: 0, small: 18, big: 54 };
/** "Fit to image" pages are sized as if the picture were shown at 96 pixels per inch. */
export const pointsPerPixel = 0.75;
/** Largest and smallest page side PDF allows, in points. */
export const pageMax = 14400;
export const pageMin = 3;

/** Where a picture goes, in hundredths of a point, measured from the bottom-left corner. */
export interface PageBox {
  pageWidth: number;
  pageHeight: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Lays out one picture of `width` × `height` pixels (as it should be seen) on its page:
 * scaled to fit inside the margins, keeping its shape, and centred.
 */
export function pageLayout(width: number, height: number, options: PageOptions): PageBox {
  if (!(width >= 1 && height >= 1)) throw new RangeError("The picture has no size.");
  const margin = Math.round(marginPoints[options.margin] * 100);
  let pageWidth: number, pageHeight: number;
  if (options.size === "fit") {
    const room = (pageMax * 100 - 2 * margin) / Math.max(width, height);
    const scale = Math.min(pointsPerPixel * 100, room);
    pageWidth = Math.max(pageMin * 100, Math.round(width * scale) + 2 * margin);
    pageHeight = Math.max(pageMin * 100, Math.round(height * scale) + 2 * margin);
  } else {
    const [short, long] = paperSizes[options.size].map((side) => Math.round(side * 100));
    const landscape = options.turn === "landscape" || (options.turn === "auto" && width > height);
    [pageWidth, pageHeight] = landscape ? [long, short] : [short, long];
  }
  const roomWidth = pageWidth - 2 * margin, roomHeight = pageHeight - 2 * margin;
  const scale = Math.min(roomWidth / width, roomHeight / height);
  const boxWidth = Math.max(1, Math.min(roomWidth, Math.round(width * scale)));
  const boxHeight = Math.max(1, Math.min(roomHeight, Math.round(height * scale)));
  return {
    pageWidth, pageHeight,
    x: Math.floor((pageWidth - boxWidth) / 2), y: Math.floor((pageHeight - boxHeight) / 2),
    width: boxWidth, height: boxHeight,
  };
}

/** One picture: its own name. Several: "images.pdf". */
export function pdfFileName(names: string[]) {
  if (names.length !== 1) return "images.pdf";
  const dot = names[0].lastIndexOf(".");
  const stem = (dot > 0 ? names[0].slice(0, dot) : names[0]).replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").trim();
  return `${stem || "images"}.pdf`;
}

/** Moves the item at `from` to `to` (both clamped), returning a new list. */
export function moveItem<T>(items: readonly T[], from: number, to: number): T[] {
  const list = items.slice();
  if (from < 0 || from >= list.length) return list;
  const [item] = list.splice(from, 1);
  list.splice(Math.max(0, Math.min(list.length, to)), 0, item);
  return list;
}

/** Most pictures in one PDF, and most bytes in total. */
export const maxImages = 500;
export const maxTotalBytes = 2 * 1024 ** 3;
