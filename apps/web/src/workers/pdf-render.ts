/// <reference lib="webworker" />
/**
 * The PDF page drawer's worker: page counts, lock checks and single pages for any tool (through
 * lib/pdf-render-client.ts), and the whole PDF to images job.
 */
import { serveTasks } from "../../../../packages/worker-runtime/src/index";
import { PdfRenderError } from "../../../../engines/pdfrender/js/errors";
import { imageFormats, imageName, zipName, type ImageFormat } from "../lib/pdf-to-images";
import type { RenderSize } from "../lib/pdf-render-size";
import { loadArchive } from "./archive-engine";
import { closePdf, isEncrypted, pageCount, renderPage, renderPixels, type RenderOptions } from "./pdf-render-engine";

export interface PageCountRequest { file: Blob; password?: string }
export interface PageCountReply { pages: number }
export interface EncryptedRequest { file: Blob }
export interface EncryptedReply { encrypted: boolean }
export type RenderPageRequest = { file: Blob; pageIndex: number } & RenderOptions;
/** Pages count from 1. Each finished picture is sent as a ConvertedImage event. */
export interface ConvertRequest { file: File; pages: number[]; format: ImageFormat; dpi: number; zip: boolean }
export interface ConvertedImage { page: number; name: string; blob: Blob; width: number; height: number }
export type ConvertReply = { zip: Blob; name: string; files: number; milliseconds: number } | { files: number; milliseconds: number };

/** Error names carry the engine's code across the worker boundary ("PdfRenderError:wrong-password"). */
function tagged<T extends unknown[], R>(handler: (...args: T) => Promise<R>) {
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

const sizeOf = (request: RenderSize): RenderSize =>
  request.width !== undefined ? { width: request.width } : { dpi: request.dpi };

async function encode(pixels: Uint8ClampedArray<ArrayBuffer>, width: number, height: number, format: ImageFormat) {
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("This browser could not make the picture.");
  context.putImageData(new ImageData(pixels, width, height), 0, 0);
  const { type } = imageFormats[format];
  const blob = await canvas.convertToBlob(format === "png" ? { type } : { type, quality: 0.92 });
  canvas.width = canvas.height = 1;
  if (blob.type !== type) throw new Error(`This browser can't save ${imageFormats[format].label} pictures. Choose JPG or PNG.`);
  return blob;
}

serveTasks<{
  pageCount: PageCountRequest;
  isEncrypted: EncryptedRequest;
  renderPage: RenderPageRequest;
  convert: ConvertRequest;
  close: Record<string, never>;
}>(self as unknown as DedicatedWorkerGlobalScope, {
  pageCount: tagged(async ({ file, password }: PageCountRequest, { signal }) =>
    ({ pages: await pageCount(file, password, signal) }) satisfies PageCountReply),

  isEncrypted: tagged(async ({ file }: EncryptedRequest, { signal }) =>
    ({ encrypted: await isEncrypted(file, signal) }) satisfies EncryptedReply),

  renderPage: tagged(async (request: RenderPageRequest, { signal, transfer }) => {
    const bitmap = await renderPage(request.file, request.pageIndex,
      { ...sizeOf(request), password: request.password, quarterTurns: request.quarterTurns, maxPixels: request.maxPixels }, signal);
    if (signal.aborted) {
      bitmap.close();
      signal.throwIfAborted();
    }
    transfer(bitmap);
    return bitmap;
  }),

  convert: tagged(async ({ file, pages, format, dpi, zip }: ConvertRequest, { signal, progress, emit }) => {
    const started = performance.now();
    const made: { path: string; file: Blob }[] = [];
    let total = 0;
    for (const [index, page] of pages.entries()) {
      signal.throwIfAborted();
      // One page's pixels at a time: drawn, encoded, then let go.
      const { width, height, pixels } = await renderPixels(file, page - 1, { dpi }, signal);
      total ||= await pageCount(file, undefined, signal);
      const blob = await encode(pixels, width, height, format);
      const name = imageName(file.name, page, total, format);
      if (zip) made.push({ path: name, file: blob });
      else await emit({ page, name, blob, width, height } satisfies ConvertedImage);
      progress((index + 1) / pages.length * (zip ? 0.9 : 1));
    }
    if (!zip) return { files: pages.length, milliseconds: performance.now() - started } satisfies ConvertReply;
    const archive = await loadArchive(signal);
    const result = await archive.zip(made, "store", { signal });
    return { zip: result.blob, name: zipName(file.name), files: made.length, milliseconds: performance.now() - started } satisfies ConvertReply;
  }),

  close: async () => {
    closePdf();
  },
});
