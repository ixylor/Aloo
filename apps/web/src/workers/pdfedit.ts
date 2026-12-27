/// <reference lib="webworker" />

import { serveTasks } from "../../../../packages/worker-runtime/src/index";
import { createEngineLoader } from "../../../../packages/engine-loader/src/index";
import manifest from "../generated/wasm-manifest.json";
import { maxMergeFiles, maxParts, maxPdfTotalBytes } from "../lib/pdf-pages";
import { loadArchive } from "./archive-engine";
import { compressPdf, type PdfPreset } from "../lib/pdf-compress";
import type { LockState, PageChoice, PdfDetails, PdfEditEngine, Turn } from "../../../../engines/pdfedit/js/pdfedit";

export interface InspectRequest { file: File }
export interface InspectReply { pages: number }
export interface MergeRequest { files: File[] }
export interface PdfReply { blob: Blob; pages: number; milliseconds: number }
/** Pages count from 1. */
export interface PagesRequest { file: File; pages: number[] }
export interface RotateRequest { file: File; turns: Turn[] }
export interface SplitRequest { file: File; parts: { name: string; pages: number[] }[]; zip: boolean }
/** For unlock, protect, repair and details: one PDF up to 1 GB. */
export interface FileRequest { file: File }
export interface LockReply { state: LockState }
/** The password is used for this one task and never kept. */
export interface UnlockRequest { file: File; password: string }
export interface ProtectRequest { file: File; password: string; print: boolean; copy: boolean }
export interface RepairReply extends PdfReply { index: boolean; other: boolean }
export type DetailsReply = PdfDetails;
export interface RemoveDetailsRequest { file: File; thumbnails: boolean }
/** Make a PDF smaller: to at most `targetBytes`, or with a preset when there is no target. */
export interface CompressPdfRequest { file: File; targetBytes?: number; preset: PdfPreset }
export interface CompressPdfReply extends PdfReply {
  keptOriginal: boolean; hitTarget: boolean; alreadyUnder: boolean;
  pictures: number; changed: number; quality: number | null; dpi: number | null;
}
export type SplitReply =
  | { zip: Blob; files: number; milliseconds: number }
  | { parts: { name: string; blob: Blob; pages: number }[]; milliseconds: number };

const worker = self as unknown as DedicatedWorkerGlobalScope;
const engines = createEngineLoader();

function loadEngine(signal: AbortSignal) {
  return engines.load("pdfedit", async ({ signal }) => {
    const { createPdfEditEngine } = await import("../../../../engines/pdfedit/js/pdfedit");
    const response = await fetch(manifest.pdfedit, { signal });
    if (!response.ok) throw new Error("The PDF tool could not be loaded. Check your connection and try again.");
    return createPdfEditEngine(await response.arrayBuffer());
  }, { signal });
}

function loadJpeg(signal: AbortSignal) {
  return engines.load("image", async ({ signal }) => {
    const { createJpegEngine } = await import("../../../../engines/image/js/jpeg");
    const response = await fetch(manifest.image, { signal });
    if (!response.ok) throw new Error("The PDF tool could not be loaded. Check your connection and try again.");
    return createJpegEngine(await response.arrayBuffer());
  }, { signal });
}

function checkSize(files: File[]) {
  if (files.reduce((sum, file) => sum + file.size, 0) > maxPdfTotalBytes) {
    throw new Error("These PDFs add up to more than 1 GB. Use smaller or fewer files.");
  }
}

/** Opens each file, runs `work`, and always closes them again. */
async function withDocuments<T>(files: File[], signal: AbortSignal,
  work: (engine: PdfEditEngine, documents: number[]) => T | Promise<T>): Promise<T> {
  checkSize(files);
  const engine = await loadEngine(signal);
  const documents: number[] = [];
  try {
    for (const file of files) {
      const data = new Uint8Array(await file.arrayBuffer());
      signal.throwIfAborted();
      try {
        documents.push(engine.open(data));
      } catch (error) {
        throw files.length > 1 ? new Error(`${file.name}: ${error instanceof Error ? error.message : "This PDF could not be read."}`) : error;
      }
    }
    return await work(engine, documents);
  } finally {
    for (const document of documents) engine.close(document);
  }
}

/** Reads one file for a one-shot engine call. */
async function bytesOf(file: File, signal: AbortSignal) {
  checkSize([file]);
  const engine = await loadEngine(signal);
  const data = new Uint8Array(await file.arrayBuffer());
  signal.throwIfAborted();
  return { engine, data };
}

function pdfBlob(bytes: Uint8Array) {
  return new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "application/pdf" });
}

function choicesFor(document: number, pages: number[], total: number): PageChoice[] {
  return pages.map((page) => {
    if (!Number.isInteger(page) || page < 1 || page > total) throw new Error(`Page ${page} is not in this PDF.`);
    return { document, page: page - 1 };
  });
}

serveTasks<{
  inspect: InspectRequest; merge: MergeRequest; pages: PagesRequest; rotate: RotateRequest; split: SplitRequest;
  lockState: FileRequest; unlock: UnlockRequest; protect: ProtectRequest; repair: FileRequest;
  details: FileRequest; removeDetails: RemoveDetailsRequest; compress: CompressPdfRequest;
}>(worker, {
  async compress({ file, targetBytes, preset }, { signal, progress }): Promise<CompressPdfReply> {
    const started = performance.now();
    const { engine, data } = await bytesOf(file, signal);
    const jpeg = await loadJpeg(signal);
    const result = await compressPdf(engine, jpeg, data, { targetBytes, preset, signal, progress });
    const { bytes, ...rest } = result;
    return { ...rest, blob: pdfBlob(bytes), milliseconds: performance.now() - started };
  },


  async lockState({ file }, { signal }): Promise<LockReply> {
    const { engine, data } = await bytesOf(file, signal);
    return { state: engine.lockState(data) };
  },

  async unlock({ file, password }, { signal }): Promise<PdfReply> {
    const started = performance.now();
    const { engine, data } = await bytesOf(file, signal);
    const { bytes, pages } = engine.unlock(data, password);
    return { blob: pdfBlob(bytes), pages, milliseconds: performance.now() - started };
  },

  async protect({ file, password, print, copy }, { signal }): Promise<PdfReply> {
    const started = performance.now();
    const { engine, data } = await bytesOf(file, signal);
    const { bytes, pages } = engine.protect(data, password, { print, copy });
    return { blob: pdfBlob(bytes), pages, milliseconds: performance.now() - started };
  },

  async repair({ file }, { signal }): Promise<RepairReply> {
    const started = performance.now();
    const { engine, data } = await bytesOf(file, signal);
    const { bytes, pages, index, other } = engine.repair(data);
    return { blob: pdfBlob(bytes), pages, index, other, milliseconds: performance.now() - started };
  },

  async details({ file }, { signal }): Promise<DetailsReply> {
    const { engine, data } = await bytesOf(file, signal);
    return engine.details(data);
  },

  async removeDetails({ file, thumbnails }, { signal }): Promise<PdfReply> {
    const started = performance.now();
    const { engine, data } = await bytesOf(file, signal);
    const { bytes, pages } = engine.removeDetails(data, { thumbnails });
    return { blob: pdfBlob(bytes), pages, milliseconds: performance.now() - started };
  },

  async inspect({ file }, { signal }): Promise<InspectReply> {
    return withDocuments([file], signal, (engine, [document]) => ({ pages: engine.pages(document) }));
  },

  async merge({ files }, { signal, progress }): Promise<PdfReply> {
    const started = performance.now();
    if (files.length < 2) throw new Error("Add at least two PDFs.");
    if (files.length > maxMergeFiles) throw new Error(`Merge up to ${maxMergeFiles} PDFs at a time.`);
    return withDocuments(files, signal, (engine, documents) => {
      progress(0.5);
      const choices = documents.flatMap((document) =>
        Array.from({ length: engine.pages(document) }, (_, page) => ({ document, page })));
      const bytes = engine.write(choices);
      progress(1);
      return { blob: pdfBlob(bytes), pages: choices.length, milliseconds: performance.now() - started };
    });
  },

  async pages({ file, pages }, { signal }): Promise<PdfReply> {
    const started = performance.now();
    if (!pages.length) throw new Error("No pages would be left. Choose at least one page to keep.");
    return withDocuments([file], signal, (engine, [document]) => {
      const bytes = engine.write(choicesFor(document, pages, engine.pages(document)));
      return { blob: pdfBlob(bytes), pages: pages.length, milliseconds: performance.now() - started };
    });
  },

  async rotate({ file, turns }, { signal }): Promise<PdfReply> {
    const started = performance.now();
    return withDocuments([file], signal, (engine, [document]) => {
      const total = engine.pages(document);
      if (turns.length !== total) throw new Error("The PDF changed. Add it again.");
      const bytes = engine.write(turns.map((turn, page) => ({ document, page, turn })));
      return { blob: pdfBlob(bytes), pages: total, milliseconds: performance.now() - started };
    });
  },

  async split({ file, parts, zip }, { signal, progress }): Promise<SplitReply> {
    const started = performance.now();
    if (!parts.length) throw new Error("Choose the pages to save.");
    if (parts.length > maxParts) throw new Error(`Split PDF makes up to ${maxParts} files at a time.`);
    const made = await withDocuments([file], signal, async (engine, [document]) => {
      const total = engine.pages(document);
      const output: { name: string; blob: Blob; pages: number }[] = [];
      for (const [index, part] of parts.entries()) {
        signal.throwIfAborted();
        output.push({ name: part.name, blob: pdfBlob(engine.write(choicesFor(document, part.pages, total))), pages: part.pages.length });
        progress((index + 1) / parts.length * (zip ? 0.8 : 1));
        // Let a cancel request through between parts.
        if (index % 20 === 19) await new Promise((resolve) => setTimeout(resolve));
      }
      return output;
    });
    if (!zip) return { parts: made, milliseconds: performance.now() - started };
    const archive = await loadArchive(signal);
    const result = await archive.zip(made.map(({ name, blob }) => ({ path: name, file: blob })), "store", { signal });
    progress(1);
    return { zip: result.blob, files: made.length, milliseconds: performance.now() - started };
  },
});

export type { Turn };
