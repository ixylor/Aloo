/// <reference lib="webworker" />

import { serveTasks } from "../../../../packages/worker-runtime/src/index";
import { createEngineLoader } from "../../../../packages/engine-loader/src/index";
import manifest from "../generated/wasm-manifest.json";
import { baseName, maxMergeFiles, maxParts, maxPdfTotalBytes } from "../lib/pdf-pages";
import { loadArchive } from "./archive-engine";
import { compressPdf, type PdfPreset } from "../lib/pdf-compress";
import { interleave } from "../lib/pdf-scans";
import { pictureFile, pictureNames, planPictures, skippedSummary } from "../lib/pdf-pictures";
import { blankSizes, isBlank, maxOrganizePages, type OrganizePage } from "../lib/pdf-organize";
import { choosePages } from "../lib/pdf-stamp";
import type { SignPictureRequest, SignRequest } from "./pdf-sign";
import { checkText, watermarkStamp, type Mark, type WatermarkOptions } from "../lib/pdf-watermark";
import { pageNumberStamp, type PageNumberOptions } from "../lib/pdf-page-numbers";
import { cropBoxes, type Margins } from "../lib/pdf-crop";
import { sheetLayout, type NUpOptions } from "../lib/pdf-n-up";
import { pictureFromFile, textPicture } from "./pdf-marks";
import type { RedactRequest } from "./pdf-redact";
import type { LockState, PageChoice, PageSize, PdfDetails, PdfEditEngine, Turn } from "../../../../engines/pdfedit/js/pdfedit";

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
/**
 * Organize PDF pages: the chosen PDFs (each with the password it needs, used for this task only)
 * and the pages to write, in order.
 */
export interface OrganizeRequest { sources: { file: File; password?: string }[]; pages: OrganizePage[] }
/** Front and back scans: one PDF of fronts and one of backs, put in page order. */
export interface ScansRequest { fronts: File; backs: File; reversed: boolean }
/** Flatten PDF: how many form fields and comments were drawn into the pages (or dropped as not printed). */
export interface FlattenReply extends PdfReply { flattened: number }
/** Save pictures from a PDF: tiny ones (under 16 pixels a side) only when asked; one ZIP or separate files. */
export interface PicturesRequest { file: File; includeTiny: boolean; zip: boolean }
export interface PicturesReply {
  files: { name: string; blob: Blob; width: number; height: number }[];
  zip?: { name: string; blob: Blob };
  /** Tiny pictures left out, and a plain line about pictures that could not be read. */
  tiny: number; skipped: number; skippedText: string;
  milliseconds: number;
}
/** Each page's size in points as it is shown. */
export interface PageSizesReply { sizes: PageSize[] }
/**
 * Add watermark to PDF: text (drawn in the built-in font, or as a picture when it needs other
 * letters) or a picture as a share of each page's width, on the pages typed ("" for all).
 */
export interface WatermarkRequest {
  file: File;
  pages: string;
  options: WatermarkOptions;
  mark: { kind: "text"; text: string; size: number; colour: string } | { kind: "picture"; file: File; share: number };
}
/** Add page numbers: on the pages typed ("" for all). */
export interface PageNumbersRequest { file: File; pages: string; options: PageNumberOptions }
/** Crop PDF: the same margins (points, on each page as shown) cut from every page, or from page `page` (from 0) only. */
export interface CropRequest { file: File; margins: Margins; page: number | null }
/** Pages per sheet: every page of the PDF, several to a sheet. */
export interface NUpRequest { file: File; options: NUpOptions }
/** `pages` sheets holding the PDF's `sourcePages` pages. */
export interface NUpReply extends PdfReply { sourcePages: number; landscape: boolean }
/** A PDF with marks on `marked` pages. */
export interface MarkedReply extends PdfReply { marked: number }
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
  organize: OrganizeRequest; scans: ScansRequest; flatten: FileRequest; pictures: PicturesRequest;
  pageSizes: FileRequest; watermark: WatermarkRequest; pageNumbers: PageNumbersRequest; crop: CropRequest;
  nUp: NUpRequest; redact: RedactRequest; sign: SignRequest; signPicture: SignPictureRequest;
}>(worker, {
  async sign(request, { signal, progress }): Promise<MarkedReply> {
    const started = performance.now();
    const { signPdf } = await import("./pdf-sign");
    const { engine, data } = await bytesOf(request.file, signal);
    const { bytes, pages } = await signPdf(data, engine.pageSizes(data), request,
      (input, layer) => engine.stamp(input, layer), signal, progress);
    return { blob: pdfBlob(bytes), pages, marked: new Set(request.marks.map(({ page }) => page)).size, milliseconds: performance.now() - started };
  },

  async signPicture(request, { signal }) {
    const { signPicture } = await import("./pdf-sign");
    const picture = await signPicture(request);
    signal.throwIfAborted();
    return picture;
  },

  async redact(request, context) {
    const { redactPdf } = await import("./pdf-redact");
    return redactPdf(request, context, loadEngine);
  },

  async nUp({ file, options }, { signal, progress }): Promise<NUpReply> {
    const started = performance.now();
    const { engine, data } = await bytesOf(file, signal);
    const sizes = engine.pageSizes(data);
    const layout = sheetLayout(sizes, options);
    progress(0.3);
    const { bytes, pages } = engine.nUp(data, layout);
    progress(1);
    return { blob: pdfBlob(bytes), pages, sourcePages: sizes.length, landscape: layout.landscape, milliseconds: performance.now() - started };
  },

  async crop({ file, margins, page }, { signal }): Promise<MarkedReply> {
    const started = performance.now();
    const { engine, data } = await bytesOf(file, signal);
    const sizes = engine.pageSizes(data);
    if (page !== null && !(Number.isInteger(page) && page >= 0 && page < sizes.length)) {
      throw new Error(`Page ${page + 1} is not in this PDF.`);
    }
    const planned = cropBoxes(sizes, page === null ? sizes.map((_, index) => index) : [page], margins);
    if ("problem" in planned) throw new Error(planned.problem);
    const { bytes, pages } = engine.crop(data, planned.boxes);
    return { blob: pdfBlob(bytes), pages, marked: planned.boxes.length, milliseconds: performance.now() - started };
  },

  async pageNumbers({ file, pages, options }, { signal, progress }): Promise<MarkedReply> {
    const started = performance.now();
    const { engine, data } = await bytesOf(file, signal);
    const sizes = engine.pageSizes(data);
    const chosen = choosePages(pages, sizes.length);
    if ("problem" in chosen) throw new Error(chosen.problem);
    const stamp = pageNumberStamp(sizes, chosen.pages, options);
    progress(0.3);
    const { bytes, pages: total } = engine.stamp(data, stamp);
    progress(1);
    return { blob: pdfBlob(bytes), pages: total, marked: stamp.pages.length, milliseconds: performance.now() - started };
  },

  async pageSizes({ file }, { signal }): Promise<PageSizesReply> {
    const { engine, data } = await bytesOf(file, signal);
    return { sizes: engine.pageSizes(data) };
  },

  async watermark({ file, pages, options, mark }, { signal, progress }): Promise<MarkedReply> {
    const started = performance.now();
    const { engine, data } = await bytesOf(file, signal);
    const sizes = engine.pageSizes(data);
    const chosen = choosePages(pages, sizes.length);
    if ("problem" in chosen) throw new Error(chosen.problem);
    let drawn: Mark;
    if (mark.kind === "text") {
      const checked = checkText(mark.text);
      if ("problem" in checked) throw new Error(checked.problem);
      drawn = checked.plain
        ? { kind: "text", text: checked.text, size: mark.size, colour: mark.colour }
        : { kind: "picture", ...await textPicture(checked.text, mark.size, mark.colour) };
    } else {
      drawn = { kind: "picture", picture: await pictureFromFile(mark.file), width: { share: mark.share } };
    }
    signal.throwIfAborted();
    progress(0.3);
    const { bytes, pages: total } = engine.stamp(data, watermarkStamp(sizes, chosen.pages, drawn, options));
    progress(1);
    return { blob: pdfBlob(bytes), pages: total, marked: chosen.pages.length, milliseconds: performance.now() - started };
  },

  async pictures({ file, includeTiny, zip }, { signal, progress }): Promise<PicturesReply> {
    const started = performance.now();
    const { engine, data } = await bytesOf(file, signal);
    const files: PicturesReply["files"] = [];
    let plan;
    try {
      plan = planPictures(engine.picturesOpen(data), includeTiny);
      const names = pictureNames(baseName(file.name), plan.save);
      for (const [index, picture] of plan.save.entries()) {
        signal.throwIfAborted();
        files.push({ name: names[index], blob: await pictureFile(engine, picture), width: picture.width, height: picture.height });
        progress((index + 1) / plan.save.length * (zip ? 0.8 : 1));
      }
    } finally {
      engine.picturesClose();
    }
    const reply: PicturesReply = {
      files, tiny: plan.tiny, skipped: plan.skipped.length, skippedText: skippedSummary(plan.skipped),
      milliseconds: 0,
    };
    if (zip && files.length > 1) {
      const archive = await loadArchive(signal);
      const result = await archive.zip(files.map(({ name, blob }) => ({ path: name, file: blob })), "store", { signal });
      reply.zip = { name: `${baseName(file.name)}-pictures.zip`, blob: result.blob };
      reply.files = [];
    }
    progress(1);
    reply.milliseconds = performance.now() - started;
    return reply;
  },

  async flatten({ file }, { signal }): Promise<FlattenReply> {
    const started = performance.now();
    const { engine, data } = await bytesOf(file, signal);
    const { bytes, pages, flattened } = engine.flatten(data);
    return { blob: pdfBlob(bytes), pages, flattened, milliseconds: performance.now() - started };
  },

  async scans({ fronts, backs, reversed }, { signal, progress }): Promise<PdfReply> {
    const started = performance.now();
    return withDocuments([fronts, backs], signal, (engine, documents) => {
      const order = interleave(engine.pages(documents[0]), engine.pages(documents[1]), reversed);
      if (!Array.isArray(order)) throw new Error(order.problem);
      progress(0.5);
      const bytes = engine.write(order.map(({ side, page }) => ({ document: documents[side], page })));
      progress(1);
      return { blob: pdfBlob(bytes), pages: order.length, milliseconds: performance.now() - started };
    });
  },

  async organize({ sources, pages }, { signal, progress }): Promise<PdfReply> {
    const started = performance.now();
    if (!pages.length) throw new Error("No pages are left. Add or keep at least one page.");
    if (pages.length > maxOrganizePages) throw new Error("The PDF would have too many pages.");
    checkSize(sources.map(({ file }) => file));
    const engine = await loadEngine(signal);
    const documents: number[] = [];
    try {
      for (const { file, password } of sources) {
        const data = new Uint8Array(await file.arrayBuffer());
        signal.throwIfAborted();
        try {
          documents.push(password ? engine.openWithPassword(data, password) : engine.open(data));
        } catch (error) {
          throw sources.length > 1 ? new Error(`${file.name}: ${error instanceof Error ? error.message : "This PDF could not be read."}`) : error;
        }
      }
      progress(0.3);
      const sizes = blankSizes(pages, (source, page) => engine.pageSize(documents[source], page));
      const blanks = new Map<string, number>();
      const choices: PageChoice[] = pages.map((page, index) => {
        if (!isBlank(page)) {
          if (documents[page.source] === undefined) throw new Error("A page comes from a PDF that is not open. Start over.");
          return { document: documents[page.source], page: page.page, turn: page.turn };
        }
        const { width, height } = sizes[index]!;
        const key = `${width}x${height}`;
        let blank = blanks.get(key);
        if (blank === undefined) {
          blank = engine.openBlank(width, height);
          documents.push(blank);
          blanks.set(key, blank);
        }
        return { document: blank, page: 0, turn: page.turn };
      });
      const bytes = engine.write(choices);
      progress(1);
      return { blob: pdfBlob(bytes), pages: choices.length, milliseconds: performance.now() - started };
    } finally {
      for (const document of documents) engine.close(document);
    }
  },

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
