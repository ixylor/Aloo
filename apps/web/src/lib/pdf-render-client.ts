/**
 * PDF pages as pictures from any tool page: a small client for the page drawer's worker
 * (workers/pdf-render.ts). Worker code that wants pages directly can use
 * workers/pdf-render-engine.ts instead.
 *
 * Passwords are sent to the worker for one call and never kept, logged or put into errors.
 * Failures from the engine are PdfRenderError with a code:
 * "password-needed" (locked, no password given), "wrong-password", "damaged", "unsupported",
 * "too-large", "no-memory" or "argument".
 */
import { runTask } from "../../../../packages/worker-runtime/src/index";
import { PdfRenderError, type PdfRenderErrorCode } from "../../../../engines/pdfrender/js/errors";
import type { RenderSize } from "./pdf-render-size";
import type {
  EncryptedReply, EncryptedRequest, PageCountReply, PageCountRequest, RenderPageRequest,
} from "../workers/pdf-render";

export { PdfRenderError, type PdfRenderErrorCode };

const codes = new Set<string>(["password-needed", "wrong-password", "damaged", "unsupported", "too-large", "no-memory", "argument"]);

let worker: Worker | undefined;

export function pdfRenderWorker() {
  if (!worker) {
    worker = new Worker(new URL("../workers/pdf-render.ts", import.meta.url), { type: "module" });
    worker.addEventListener("error", stopPdfRenderWorker, { once: true });
    worker.addEventListener("messageerror", stopPdfRenderWorker, { once: true });
  }
  return worker;
}

export function stopPdfRenderWorker() {
  worker?.terminate();
  worker = undefined;
}

/** Turns a worker error named "PdfRenderError:<code>" back into a PdfRenderError. */
export function asRenderError(error: unknown) {
  if (error instanceof Error && error.name.startsWith("PdfRenderError:")) {
    const code = error.name.slice("PdfRenderError:".length);
    if (codes.has(code)) return new PdfRenderError(code as PdfRenderErrorCode);
  }
  return error;
}

async function call<T>(type: string, payload: unknown, signal?: AbortSignal): Promise<T> {
  try {
    return await runTask<T>(pdfRenderWorker(), type, payload, { signal });
  } catch (error) {
    throw asRenderError(error);
  }
}

export interface RenderPageOptions {
  /** For a locked PDF (such as an e-Aadhaar or e-PAN): used for this call only. */
  password?: string;
  /** Extra clockwise quarter turns on top of the page's own rotation. */
  quarterTurns?: 0 | 1 | 2 | 3;
  /** Scale down before drawing if the requested size would exceed this many pixels. */
  maxPixels?: number;
  signal?: AbortSignal;
}

/**
 * Draws page `pageIndex` (from 0) of `file` at `dpi`, or to `width` pixels wide, on white.
 * The PDF stays open in the worker for the next call on the same Blob, unless a password was given.
 */
export function renderPage(file: Blob, pageIndex: number, size: RenderSize & RenderPageOptions): Promise<ImageBitmap> {
  const { signal, ...rest } = size;
  return call<ImageBitmap>("renderPage", { file, pageIndex, ...rest } satisfies RenderPageRequest, signal);
}

export async function pageCount(file: Blob, options: { password?: string; signal?: AbortSignal } = {}) {
  return (await call<PageCountReply>("pageCount",
    { file, password: options.password } satisfies PageCountRequest, options.signal)).pages;
}

/** True when the PDF needs a password to open. */
export async function isEncrypted(file: Blob, options: { signal?: AbortSignal } = {}) {
  return (await call<EncryptedReply>("isEncrypted", { file } satisfies EncryptedRequest, options.signal)).encrypted;
}
