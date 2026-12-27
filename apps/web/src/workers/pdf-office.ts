/// <reference lib="webworker" />
/**
 * PDF to Word, Excel and PowerPoint. Reads each page's words, their boxes and the pictures on it
 * with the page drawer (PDFium), reads scanned pages with the text reader (Tesseract) when asked,
 * lays the page out again (lib/pdf-office.ts), writes the Office parts (lib/ooxml.ts) and packs
 * them with the archive engine. A password is used for this one job and never kept.
 */
import { serveTasks } from "../../../../packages/worker-runtime/src/index";
import type { RenderedPage } from "../../../../engines/pdfrender/js/pdfrender";
import { docx, officeTypes, pptx, slideSide, xlsx, type DocPage, type Part, type Picture, type Sheet, type Slide } from "../lib/ooxml";
import {
  layoutPage, layoutText, maxOfficePages, pictureDpi, sheetRows, wordBlocks, type Box, type OfficeKind, type Word,
} from "../lib/pdf-office";
import { hasOwnText, ocrDpi, toGray, type OcrLanguage } from "../lib/ocr";
import { maxRenderPixels, pageSizeInPixels } from "../lib/pdf-render-size";
import { loadArchive } from "./archive-engine";
import { loadOcr } from "./ocr-engine";
import { closePdf, tagged, withPdf } from "./pdf-render-engine";

export interface CheckRequest { file: Blob; password?: string }
/** `withoutText`: pages (of the first `maxOfficePages`) with no words of their own, such as scans. */
export interface CheckReply { pages: number; withoutText: number }

export interface ConvertRequest {
  file: Blob;
  password?: string;
  kind: OfficeKind;
  /** The document's title (the PDF's name without ".pdf"). */
  title: string;
  /** Word: each page as a picture with its words behind it. */
  keepLook?: boolean;
  /** PowerPoint: slides the shape of the first page, or widescreen (16:9). */
  slides?: "page" | "wide";
  /** Read pages with no words of their own with the text reader. */
  ocr: boolean;
  language: OcrLanguage;
}

export type ConvertEvent =
  | { kind: "download"; bytes: number }
  | { kind: "page"; page: number; pages: number; read: boolean };

export interface ConvertReply {
  blob: Blob;
  /** Pages in the PDF, and pages converted (at most `maxOfficePages`). */
  pages: number;
  converted: number;
  /** Pages read with the text reader, and pages left without text (pages from 1). */
  readPages: number[];
  emptyPages: number[];
  tables: number;
  pictures: number;
  milliseconds: number;
}

/** Biggest picture a page is drawn as for reading (A0 at 300 DPI is about 140 million pixels). */
const maxReadPixels = 48 * 1024 * 1024;
/** Biggest picture a page is drawn as for pictures and slides. */
const maxPicturePixels = 16 * 1024 * 1024;
const jpegQuality = 0.85;
/** The widescreen slide: 13.33 by 7.5 inches. */
const wide = { width: 960, height: 540 };

/** Pixels for a page at `dpi`, scaled down to at most `limit` pixels. */
function pixelsFor(size: { width: number; height: number }, dpi: number, limit: number) {
  let { width, height } = pageSizeInPixels(size, { dpi });
  const most = Math.min(limit, maxRenderPixels);
  if (width * height > most) {
    const scale = Math.sqrt(most / (width * height));
    width = Math.max(1, Math.floor(width * scale));
    height = Math.max(1, Math.floor(height * scale));
  }
  return { width, height };
}

async function bitmapOf(drawn: RenderedPage) {
  return createImageBitmap(new ImageData(drawn.pixels, drawn.width, drawn.height));
}

/** Part of a drawn page as a JPEG, at most `pictureDpi`. `scale` is pixels per point of the drawing. */
async function cut(bitmap: ImageBitmap, scale: number, box: Box): Promise<Picture | undefined> {
  const left = Math.max(0, Math.floor(box.left * scale)), top = Math.max(0, Math.floor(box.top * scale));
  const right = Math.min(bitmap.width, Math.ceil(box.right * scale)), bottom = Math.min(bitmap.height, Math.ceil(box.bottom * scale));
  if (right - left < 2 || bottom - top < 2) return undefined;
  const shrink = Math.min(1, pictureDpi / 72 / scale);
  const width = Math.max(1, Math.round((right - left) * shrink)), height = Math.max(1, Math.round((bottom - top) * shrink));
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext("2d")!;
  context.imageSmoothingQuality = "high";
  context.drawImage(bitmap, left, top, right - left, bottom - top, 0, 0, width, height);
  const data = await canvas.convertToBlob({ type: "image/jpeg", quality: jpegQuality });
  return { data, type: "jpeg", width: (right - left) / scale, height: (bottom - top) / scale };
}

serveTasks<{ check: CheckRequest; convert: ConvertRequest; close: Record<string, never> }>(
  self as unknown as DedicatedWorkerGlobalScope, {
    check: tagged(({ file, password }: CheckRequest, { signal }) =>
      withPdf(file, password, signal, (engine, pages) => {
        let withoutText = 0;
        for (let index = 0; index < Math.min(pages, maxOfficePages); index++) {
          signal.throwIfAborted();
          if (!hasOwnText(engine.pageText(index))) withoutText++;
        }
        return { pages, withoutText } satisfies CheckReply;
      })),

    convert: tagged(async (request: ConvertRequest, { signal, progress, emit }) => {
      const started = performance.now();
      const { file, password, kind, title, ocr, language } = request;
      const keepLook = kind === "word" && Boolean(request.keepLook);
      const readPages: number[] = [];
      const emptyPages: number[] = [];
      let tables = 0, pictures = 0;
      const docPages: DocPage[] = [];
      const sheets: Sheet[] = [];
      const slides: Slide[] = [];
      let slideSize = wide;
      let reader: Awaited<ReturnType<typeof loadOcr>> | undefined;

      const pages = await withPdf(file, password, signal, async (engine, pages) => {
        const total = Math.min(pages, maxOfficePages);
        for (let index = 0; index < total; index++) {
          signal.throwIfAborted();
          const size = engine.pageSize(index);
          let words: Word[] = engine.pageWords(index);
          let drawn: RenderedPage | undefined;
          let read = false;
          if (!hasOwnText(words) && ocr) {
            reader ??= await loadOcr(language, signal, (bytes) => {
              emit({ kind: "download", bytes } satisfies ConvertEvent).catch(() => undefined);
            });
            const { width, height } = pixelsFor(size, ocrDpi, maxReadPixels);
            drawn = engine.render(index, width, height, 0);
            const dpi = Math.max(70, Math.min(2400, Math.round(drawn.width / Math.max(1, size.width) * 72)));
            const found = reader.recognize({ width: drawn.width, height: drawn.height, channels: 1, data: toGray(drawn.pixels, drawn.width, drawn.height) }, { dpi });
            const points = size.width / drawn.width;
            words = found.words.map((word) => ({
              text: word.text, left: word.left * points, top: word.top * points, right: word.right * points,
              bottom: word.bottom * points, size: (word.bottom - word.top) * points, bold: false,
            }));
            read = true;
            readPages.push(index + 1);
          }
          if (!hasOwnText(words)) emptyPages.push(index + 1);
          const boxes = kind === "excel" ? [] : engine.pagePictures(index);
          const layout = layoutPage(words, boxes, size.width, size.height);
          tables += layout.blocks.filter((block) => block.kind === "table").length;

          // Pictures of the page (for slides and the page look) and of parts of it, drawn once.
          let bitmap: ImageBitmap | undefined;
          let scale = 1;
          const drawing = async () => {
            if (!bitmap) {
              if (!drawn) {
                const { width, height } = pixelsFor(size, pictureDpi, maxPicturePixels);
                drawn = engine.render(index, width, height, 0);
              }
              bitmap = await bitmapOf(drawn);
              scale = drawn.width / Math.max(1, size.width);
            }
            return bitmap;
          };
          const wholePage = async () => cut(await drawing(), scale, { left: 0, top: 0, right: size.width, bottom: size.height });

          if (kind === "excel") {
            const sheet = sheetRows(layout);
            if (!sheet.rows.length) {
              sheet.rows = [[ocr ? `Page ${index + 1} has no text that could be read.` : `Page ${index + 1} has no text (it may be a scan). Turn on "Read scanned pages too" to read it.`]];
              sheet.widths = [60];
            }
            sheets.push({ name: `Page ${index + 1}`, ...sheet });
          } else if (kind === "powerpoint") {
            if (index === 0) slideSize = request.slides === "page" ? { width: slideSide(size.width), height: slideSide(size.height) } : wide;
            const picture = await wholePage();
            if (picture) {
              const fit = Math.min(slideSize.width / size.width, slideSize.height / size.height);
              const width = size.width * fit, height = size.height * fit;
              slides.push({
                picture: { ...picture, width, height },
                left: (slideSize.width - width) / 2, top: (slideSize.height - height) / 2, text: layoutText(layout),
              });
              pictures++;
            }
          } else if (keepLook) {
            const picture = await wholePage();
            docPages.push({
              width: size.width, height: size.height, look: picture,
              blocks: layoutText(layout).split("\n").filter((line) => line.trim()).map((text) => ({ kind: "paragraph", text })),
            });
            if (picture) pictures++;
          } else {
            const cuts = new Map<number, Picture>();
            for (const block of layout.blocks) {
              if (block.kind !== "picture") continue;
              signal.throwIfAborted();
              const picture = await cut(await drawing(), scale, block.box);
              if (picture) cuts.set(block.index, picture);
            }
            pictures += cuts.size;
            docPages.push({ width: size.width, height: size.height, blocks: wordBlocks(layout, (at) => cuts.get(at)) });
          }
          (bitmap as ImageBitmap | undefined)?.close();
          await emit({ kind: "page", page: index + 1, pages: total, read } satisfies ConvertEvent);
          progress((index + 1) / total);
        }
        return pages;
      });

      signal.throwIfAborted();
      const created = new Date();
      let parts: Part[];
      if (kind === "excel") parts = xlsx({ title, created, sheets });
      else if (kind === "powerpoint") parts = pptx({ title, created, ...slideSize, slides });
      else parts = docx({ title, created, pages: docPages });
      const archive = await loadArchive(signal);
      const packed = await archive.zip(parts.map(({ path, data }) => ({
        path, file: typeof data === "string" ? new Blob([data], { type: "application/xml" }) : data, lastModified: created.getTime(),
      })), "smaller", { signal });
      const type = officeTypes[kind === "word" ? "docx" : kind === "excel" ? "xlsx" : "pptx"];
      return {
        blob: new Blob([packed.blob], { type }), pages, converted: Math.min(pages, maxOfficePages), readPages, emptyPages,
        tables, pictures, milliseconds: performance.now() - started,
      } satisfies ConvertReply;
    }),

    close: async () => {
      closePdf();
    },
  });

