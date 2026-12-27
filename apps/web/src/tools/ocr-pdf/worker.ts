/// <reference lib="webworker" />
/**
 * OCR PDF: draws each page at 300 DPI with the page drawer (PDFium), reads its text with the
 * text reader (Tesseract), and puts the words over the page as invisible text with the page
 * editor (qpdf), keeping the page itself as it is. Or keeps only the text. A password is used
 * for this one job and never kept.
 */
import { serveTasks } from "../../../../../packages/worker-runtime/src/index";
import { createEngineLoader } from "../../../../../packages/engine-loader/src/index";
import manifest from "../../generated/wasm-manifest.json";
import { hasOwnText, ocrDpi, pagesText, textLayerContent, toGray, type OcrLanguage } from "../../lib/ocr";
import { maxRenderPixels, pageSizeInPixels } from "../../lib/pdf-render-size";
import { closePdf, pageCount, tagged, withPdf } from "../../workers/pdf-render-engine";
import { loadOcr } from "../../workers/ocr-engine";
import type { TextLayerPage } from "../../../../../engines/pdfedit/js/pdfedit";

export interface CountRequest { file: Blob; password?: string }
export interface CountReply { pages: number }
export interface OcrRequest {
  file: Blob;
  password?: string;
  language: OcrLanguage;
  /** "pdf": a searchable copy; "txt": the text only. */
  output: "pdf" | "txt";
  /** Leave pages that already have their own text as they are. */
  skipText: boolean;
}
/** Sent for each page as it is done (pages from 1). */
export type OcrEvent =
  | { kind: "download"; bytes: number }
  | { kind: "page"; page: number; words: number; skipped: boolean };
export interface OcrReply {
  pages: number;
  read: number;
  skipped: number[];
  words: number;
  text: string;
  /** The searchable PDF, for output "pdf". */
  pdf?: Blob;
  milliseconds: number;
}

/** Biggest picture a page is drawn as (A0 at 300 DPI is about 140 million pixels). */
const maxPagePixels = 48 * 1024 * 1024;

const engines = createEngineLoader();

function loadPdfEdit(signal: AbortSignal) {
  return engines.load("pdfedit", async ({ signal }) => {
    const { createPdfEditEngine } = await import("../../../../../engines/pdfedit/js/pdfedit");
    const response = await fetch((manifest as Record<string, string>).pdfedit!, { signal });
    if (!response.ok) throw new Error("The PDF tool could not be loaded. Check your connection and try again.");
    return createPdfEditEngine(await response.arrayBuffer());
  }, { signal });
}

serveTasks<{ count: CountRequest; ocr: OcrRequest; close: Record<string, never> }>(
  self as unknown as DedicatedWorkerGlobalScope, {
    count: tagged(async ({ file, password }: CountRequest, { signal }) =>
      ({ pages: await pageCount(file, password, signal) }) satisfies CountReply),

    ocr: tagged(async ({ file, password, language, output, skipText }: OcrRequest, { signal, progress, emit }) => {
      const started = performance.now();
      const reader = await loadOcr(language, signal, (bytes) => {
        emit({ kind: "download", bytes } satisfies OcrEvent).catch(() => undefined);
      });
      const layers: TextLayerPage[] = [];
      const texts: string[] = [];
      const skipped: number[] = [];
      let words = 0;
      const pages = await withPdf(file, password, signal, async (engine, pages) => {
        for (let index = 0; index < pages; index++) {
          signal.throwIfAborted();
          if (skipText && hasOwnText(engine.pageText(index))) {
            skipped.push(index + 1);
            texts.push(engine.pageText(index).map((line) => line.text).join("\n"));
            await emit({ kind: "page", page: index + 1, words: 0, skipped: true } satisfies OcrEvent);
            progress((index + 1) / pages);
            continue;
          }
          let { width, height } = pageSizeInPixels(engine.pageSize(index), { dpi: ocrDpi });
          const limit = Math.min(maxPagePixels, maxRenderPixels);
          if (width * height > limit) {
            const scale = Math.sqrt(limit / (width * height));
            width = Math.max(1, Math.floor(width * scale));
            height = Math.max(1, Math.floor(height * scale));
          }
          const drawn = engine.render(index, width, height, 0);
          const dpi = Math.max(70, Math.min(2400, Math.round(ocrDpi * drawn.width / Math.max(1, width))));
          const gray = toGray(drawn.pixels, drawn.width, drawn.height);
          const page = reader.recognize({ width: drawn.width, height: drawn.height, channels: 1, data: gray }, { dpi });
          words += page.words.length;
          texts.push(page.text);
          if (output === "pdf" && page.words.length) {
            layers.push({ page: index, width: drawn.width, height: drawn.height, content: textLayerContent(page.words, drawn.width, drawn.height) });
          }
          await emit({ kind: "page", page: index + 1, words: page.words.length, skipped: false } satisfies OcrEvent);
          progress((index + 1) / pages);
        }
        return pages;
      });
      const reply: OcrReply = {
        pages, read: pages - skipped.length, skipped, words, text: pagesText(texts), milliseconds: 0,
      };
      if (output === "pdf") {
        signal.throwIfAborted();
        const editor = await loadPdfEdit(signal);
        const written = editor.textLayer(new Uint8Array(await file.arrayBuffer()), layers, password ?? "");
        reply.pdf = new Blob([written.bytes as BlobPart], { type: "application/pdf" });
      }
      reply.milliseconds = performance.now() - started;
      return reply;
    }),

    close: async () => {
      closePdf();
    },
  });
