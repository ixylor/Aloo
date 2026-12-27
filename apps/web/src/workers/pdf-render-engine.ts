/// <reference lib="webworker" />
/**
 * PDF pages as pictures and their text, for use inside any worker (PDF to images, ID card print,
 * PDF to text). Loads the page drawer (PDFium) once per worker on first use.
 *
 * Passwords: a password goes straight to the engine for one open and is never kept. A file
 * opened with a password is closed again before the call returns; only a file that opened
 * without one stays open, for the next call on the same Blob (such as page thumbnails).
 */
import { createEngineLoader } from "../../../../packages/engine-loader/src/index";
import manifest from "../generated/wasm-manifest.json";
import type { PdfRenderEngine } from "../../../../engines/pdfrender/js/pdfrender";
import { PdfRenderError } from "../../../../engines/pdfrender/js/errors";
import { maxRenderPixels, maxRenderSide, pageSizeInPixels, type RenderSize } from "../lib/pdf-render-size";

const engines = createEngineLoader();
let loaded: PdfRenderEngine | undefined;

export async function loadPdfRender(signal: AbortSignal) {
  loaded = await engines.load("pdfrender", async ({ signal }) => {
    const { createPdfRenderEngine } = await import("../../../../engines/pdfrender/js/pdfrender");
    const response = await fetch((manifest as Record<string, string>).pdfrender, { signal });
    if (!response.ok) throw new Error("The PDF reader could not be loaded. Check your connection and try again.");
    return createPdfRenderEngine(await response.arrayBuffer());
  }, { signal });
  return loaded;
}

/** The Blob open in the engine (opened without a password) and its page count. */
let open: { file: Blob; pages: number } | undefined;

/** Closes any open PDF and frees its memory. */
export function closePdf() {
  open = undefined;
  loaded?.close();
}

/** Opens `file` (or reuses it when it is open already), runs `work`, and closes it when a password was used. */
export async function withPdf<T>(file: Blob, password: string | undefined, signal: AbortSignal,
  work: (engine: PdfRenderEngine, pages: number) => T | Promise<T>): Promise<T> {
  const engine = await loadPdfRender(signal);
  try {
    let pages: number;
    if (password || !open || open.file !== file) {
      closePdf();
      const data = new Uint8Array(await file.arrayBuffer());
      signal.throwIfAborted();
      pages = engine.open(data, password || undefined);
      open = { file, pages };
    } else pages = open.pages;
    return await work(engine, pages);
  } catch (error) {
    closePdf();
    throw error;
  } finally {
    if (password) closePdf();
  }
}

export type RenderOptions = RenderSize & {
  /** For a locked PDF: used for this call only. */
  password?: string;
  /** Extra clockwise quarter turns on top of the page's own rotation. */
  quarterTurns?: 0 | 1 | 2 | 3;
  maxPixels?: number;
};

/** Draws one page (from 0) as RGBA pixels on white. */
export function renderPixels(file: Blob, pageIndex: number, options: RenderOptions, signal: AbortSignal) {
  return withPdf(file, options.password, signal, (engine, pages) => {
    if (!Number.isInteger(pageIndex) || pageIndex < 0 || pageIndex >= pages) {
      throw new RangeError(`This PDF has ${pages} ${pages === 1 ? "page" : "pages"}.`);
    }
    const turns = options.quarterTurns ?? 0;
    const size = engine.pageSize(pageIndex);
    const shown = turns % 2 ? { width: size.height, height: size.width } : size;
    const { width, height } = pageSizeInPixels(shown, options);
    if (options.maxPixels === undefined) return engine.render(pageIndex, width, height, turns);
    if (!Number.isSafeInteger(options.maxPixels) || options.maxPixels < 1) {
      throw new RangeError("Choose a whole number of pixels above 0.");
    }
    const pixels = Math.min(maxRenderPixels, options.maxPixels);
    const side = Math.min(maxRenderSide, pixels);
    const scale = Math.min(1, side / width, side / height, Math.sqrt(pixels / width / height));
    return engine.render(pageIndex, Math.max(1, Math.floor(width * scale)), Math.max(1, Math.floor(height * scale)), turns);
  });
}

/** Draws one page (from 0) as an ImageBitmap, which can be transferred to another thread. */
export async function renderPage(file: Blob, pageIndex: number, options: RenderOptions, signal: AbortSignal) {
  const { width, height, pixels } = await renderPixels(file, pageIndex, options, signal);
  return createImageBitmap(new ImageData(pixels, width, height));
}

/** The page count; a locked PDF needs its password. */
export function pageCount(file: Blob, password: string | undefined, signal: AbortSignal) {
  return withPdf(file, password, signal, (_engine, pages) => pages);
}

/** True when the PDF needs a password to open. */
export async function isEncrypted(file: Blob, signal: AbortSignal) {
  try {
    await pageCount(file, undefined, signal);
    return false;
  } catch (error) {
    if ((error as { code?: unknown }).code === "password-needed") return true;
    throw error;
  }
}

/** Error names carry the engine's code across the worker boundary ("PdfRenderError:wrong-password"). */
export function tagged<T extends unknown[], R>(handler: (...args: T) => Promise<R>) {
  return async (...args: T) => {
    try {
      return await handler(...args);
    } catch (error) {
      if (error instanceof PdfRenderError) {
        const tagged = new Error(error.message);
        tagged.name = `PdfRenderError:${error.code}`;
        throw tagged;
      }
      throw error;
    }
  };
}
