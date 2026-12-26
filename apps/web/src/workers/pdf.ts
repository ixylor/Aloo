/// <reference lib="webworker" />

import { serveTasks } from "../../../../packages/worker-runtime/src/index";
import { createEngineLoader } from "../../../../packages/engine-loader/src/index";
import manifest from "../generated/wasm-manifest.json";
import { maxImages, maxTotalBytes, pageLayout, type PageOptions } from "../lib/pdf-layout";
import { openImage } from "./image";
import type { JpegInfo, PdfEngine } from "../../../../engines/pdf/js/pdf";

export interface ImagesToPdfRequest { files: File[]; options: PageOptions }
export interface ImagesToPdfReply {
  blob: Blob;
  pages: number;
  /** Pictures that were not JPG (or were a JPG kind PDF can't hold) and were saved as JPG first. */
  converted: number;
  before: number;
  milliseconds: number;
}

const worker = self as unknown as DedicatedWorkerGlobalScope;
const engines = createEngineLoader();

function loadPdf(signal: AbortSignal) {
  return engines.load("pdf", async ({ signal }) => {
    const { createPdfEngine } = await import("../../../../engines/pdf/js/pdf");
    const response = await fetch(manifest.pdf, { signal });
    if (!response.ok) throw new Error("The PDF tool could not be loaded. Check your connection and try again.");
    return createPdfEngine(await response.arrayBuffer());
  }, { signal });
}

/** Draws a picture on white (so see-through parts turn white) and saves it as a JPG. */
async function toJpeg(engine: PdfEngine, file: File, signal: AbortSignal) {
  const bitmap = await openImage(file, signal);
  let blob: Blob;
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext("2d", { alpha: false });
    if (!context) throw new Error("This browser cannot prepare a picture this large.");
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0);
    blob = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.92 });
    canvas.width = canvas.height = 1;
  } finally {
    bitmap.close();
  }
  signal.throwIfAborted();
  if (blob.type !== "image/jpeg") throw new Error("This browser cannot save pictures as JPG. Try another browser.");
  const info = await engine.readJpeg(blob);
  if (typeof info === "number") throw new Error("This browser made a picture that could not be read. Try another browser.");
  return { blob, info };
}

async function pageImage(engine: PdfEngine, file: File, signal: AbortSignal): Promise<{ blob: Blob; info: JpegInfo; converted: boolean }> {
  const head = new Uint8Array(await file.slice(0, 3).arrayBuffer());
  signal.throwIfAborted();
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) {
    const info = await engine.readJpeg(file);
    signal.throwIfAborted();
    // A JPG goes in as it is, without being saved again.
    if (typeof info !== "number" && file.size <= 0xffffffff) return { blob: file, info, converted: false };
  }
  return { ...await toJpeg(engine, file, signal), converted: true };
}

serveTasks<{ imagesToPdf: ImagesToPdfRequest }>(worker, {
  async imagesToPdf({ files, options }, { signal, progress }): Promise<ImagesToPdfReply> {
    const started = performance.now();
    if (!files.length) throw new Error("Add at least one picture.");
    if (files.length > maxImages) throw new Error(`A PDF can have up to ${maxImages} pictures. Remove some and try again.`);
    const before = files.reduce((sum, file) => sum + file.size, 0);
    if (before > maxTotalBytes) throw new Error("These pictures add up to more than 2 GB. Use fewer pictures.");
    const engine = await loadPdf(signal);
    signal.throwIfAborted();
    const pdf = engine.createDocument();
    let converted = 0;
    for (const [index, file] of files.entries()) {
      progress(index / files.length);
      let page;
      try {
        page = await pageImage(engine, file, signal);
      } catch (error) {
        signal.throwIfAborted();
        throw new Error(`${file.name}: ${error instanceof Error ? error.message : "This picture could not be read."}`);
      }
      signal.throwIfAborted();
      const { blob, info } = page;
      // Exif orientations 5 to 8 turn the picture on its side.
      const sideways = info.orientation >= 5;
      const box = pageLayout(sideways ? info.height : info.width, sideways ? info.width : info.height, options);
      pdf.addJpeg(blob, info, box);
      if (page.converted) converted++;
    }
    const blob = pdf.finish();
    progress(1);
    return { blob, pages: pdf.pages, converted, before, milliseconds: performance.now() - started };
  },
});
