/** Pure helpers for PDF to images: formats, resolutions, page choices and file names. Pages count from 1. */
import { baseName, keepPages, parseRanges } from "./pdf-pages";
import { fitsRenderLimit, pageSizeInPixels } from "./pdf-render-size";

export type ImageFormat = "jpeg" | "png" | "webp";

export const imageFormats: Record<ImageFormat, { type: string; extension: string; label: string }> = {
  jpeg: { type: "image/jpeg", extension: "jpg", label: "JPG" },
  png: { type: "image/png", extension: "png", label: "PNG" },
  webp: { type: "image/webp", extension: "webp", label: "WebP" },
};

export const dpiChoices = [72, 150, 300] as const;
export type DpiChoice = (typeof dpiChoices)[number];

/** Most pages one job saves. */
export const maxImagePages = 2000;

/** The pages to save: every page when `text` is blank, else the ranges typed (each page once, in page order). */
export function choosePages(text: string, total: number): { pages: number[] } | { problem: string } {
  if (!text.trim()) {
    if (total > maxImagePages) return { problem: `This PDF has more than ${maxImagePages} pages. Type the pages you want.` };
    return { pages: Array.from({ length: total }, (_, index) => index + 1) };
  }
  const ranges = parseRanges(text, total);
  if ("problem" in ranges) return ranges;
  const pages = keepPages(ranges.groups);
  if (pages.length > maxImagePages) return { problem: `That is more than ${maxImagePages} pages. Choose fewer.` };
  return { pages };
}

/** "notes-page-07.png": page numbers padded to the width of the last page number. */
export function imageName(pdfName: string, page: number, total: number, format: ImageFormat) {
  const digits = String(Math.max(total, 1)).length;
  return `${baseName(pdfName)}-page-${String(page).padStart(digits, "0")}.${imageFormats[format].extension}`;
}

export const zipName = (pdfName: string) => `${baseName(pdfName)}-images.zip`;

/** Pixel size of a page of `size` points at `dpi`, and whether it can be drawn. */
export function pagePixels(size: { width: number; height: number }, dpi: number) {
  const pixels = pageSizeInPixels(size, { dpi });
  return { ...pixels, fits: fitsRenderLimit(pixels.width, pixels.height) };
}
