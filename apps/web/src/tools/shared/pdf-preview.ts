/** A drawn PDF page in a canvas, for the page mark, crop and pages-per-sheet tools. */
import { renderPage, stopPdfRenderWorker } from "../../lib/pdf-render-client";

export { stopPdfRenderWorker };

/**
 * Draws page `pageIndex` (from 0) of `file` into `canvas`, `width` pixels wide (on white, as the
 * page is shown). Resolves to false when it could not be drawn; the canvas is then left empty.
 */
export async function drawPage(canvas: HTMLCanvasElement, file: Blob, pageIndex: number, width: number, signal?: AbortSignal) {
  try {
    const bitmap = await renderPage(file, pageIndex, { width, maxPixels: 4_000_000, signal });
    try {
      if (signal?.aborted) return false;
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const drawing = canvas.getContext("2d");
      if (!drawing) return false;
      drawing.drawImage(bitmap, 0, 0);
      return true;
    } finally {
      bitmap.close();
    }
  } catch {
    return false;
  }
}

/**
 * Shows a page (page 1 unless `pageIndex` says otherwise) of a new PDF in `figure` (a canvas
 * and a caption), or hides it when it cannot be drawn.
 */
export async function showResultPage(figure: HTMLElement, file: Blob, signal?: AbortSignal, pageIndex = 0) {
  const canvas = figure.querySelector("canvas")!;
  figure.hidden = true;
  const caption = `Page ${pageIndex + 1} of the new PDF`;
  figure.querySelector("figcaption")!.textContent = caption;
  canvas.setAttribute("aria-label", caption);
  if (await drawPage(canvas, file, pageIndex, 600, signal)) figure.hidden = false;
}
