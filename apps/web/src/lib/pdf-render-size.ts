/** Picture sizes for drawing PDF pages (pure helpers for the page drawer and its tools). */

/** Draw at a resolution (dots per inch), or to a width in pixels (the height follows the page). */
export type RenderSize = { dpi: number; width?: undefined } | { width: number; dpi?: undefined };

/** ALLOO_PDFRENDER_MAX_PIXELS and ALLOO_PDFRENDER_MAX_SIDE (engines/pdfrender/src/alloo_pdfrender.h). */
export const maxRenderPixels = 64 * 1024 * 1024;
export const maxRenderSide = 32768;

/** Pixels for a page of `size` points (1/72 inch), at least 1 a side. */
export function pageSizeInPixels(size: { width: number; height: number }, choice: RenderSize) {
  const pageWidth = Number.isFinite(size.width) && size.width > 0 ? size.width : 1;
  const pageHeight = Number.isFinite(size.height) && size.height > 0 ? size.height : 1;
  let width: number, height: number;
  if (choice.width !== undefined) {
    if (!Number.isFinite(choice.width) || choice.width <= 0) throw new RangeError("Choose a width above 0 pixels.");
    width = Math.round(choice.width);
    height = Math.round(choice.width * pageHeight / pageWidth);
  } else {
    if (!Number.isFinite(choice.dpi) || choice.dpi <= 0) throw new RangeError("Choose a DPI above 0.");
    width = Math.round(pageWidth / 72 * choice.dpi);
    height = Math.round(pageHeight / 72 * choice.dpi);
  }
  return { width: Math.max(1, width), height: Math.max(1, height) };
}

/** True when a picture of this many pixels can be drawn. */
export const fitsRenderLimit = (width: number, height: number) =>
  width <= maxRenderSide && height <= maxRenderSide && width * height <= maxRenderPixels;
