import type { TaskContext } from "../../../../packages/worker-runtime/src/index";
import type { PageChoice, PdfEditEngine } from "../../../../engines/pdfedit/js/pdfedit";
import type { PdfRenderEngine } from "../../../../engines/pdfrender/js/pdfrender";
import { coverPixels } from "../lib/hide-details";
import type { PageBox } from "../lib/pdf-layout";
import { maxRedactBytes, redactPlan, redactScale, type RedactBox } from "../lib/pdf-redact";
import { jpegPagesToPdf } from "./pdf-engine";
import { canKeepPdfPages } from "./pdf-redact-check";
import { closePdf, withPdf } from "./pdf-render-engine";
import type { PdfReply } from "./pdfedit";

export interface RedactRequest { file: File; password?: string; boxes: RedactBox[]; allPictures: boolean }
export interface RedactReply extends PdfReply { allPictures: boolean; fallback: boolean }
type Picture = { jpeg: Blob; box: PageBox };
type Progress = Pick<TaskContext, "signal" | "progress">;

async function pictureOf(engine: PdfRenderEngine, page: number, boxes: RedactBox[]): Promise<Picture> {
  const size = engine.pageSize(page);
  const { width, height } = redactScale(size);
  const { pixels } = engine.render(page, width, height);
  for (const box of boxes) {
    coverPixels(pixels, width, height, {
      x: box.x * width, y: box.y * height, width: box.width * width, height: box.height * height,
    }, "black");
  }
  const pageWidth = Math.round(size.width * 100);
  const pageHeight = Math.round(size.height * 100);
  const canvas = new OffscreenCanvas(width, height);
  try {
    const drawing = canvas.getContext("2d");
    if (!drawing) throw new Error("This browser could not draw the PDF page.");
    drawing.putImageData(new ImageData(pixels, width, height), 0, 0);
    const jpeg = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.94 });
    if (jpeg.type !== "image/jpeg") throw new Error("This browser could not save the PDF page as a picture.");
    return { jpeg, box: { pageWidth, pageHeight, x: 0, y: 0, width: pageWidth, height: pageHeight } };
  } finally {
    canvas.width = canvas.height = 1;
  }
}

function pdfBlob(bytes: Uint8Array) {
  return new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "application/pdf" });
}

function withDocument<T>(engine: PdfEditEngine, bytes: Uint8Array, read: (document: number) => T, password?: string) {
  const document = password ? engine.openWithPassword(bytes, password) : engine.open(bytes);
  try {
    return read(document);
  } finally {
    engine.close(document);
  }
}

function choices(document: number, count: number) {
  return Array.from({ length: count }, (_, page) => ({ document, page }));
}

async function packPictures(engine: PdfEditEngine, pictures: Picture[], signal: AbortSignal) {
  // The picture writer can put up to 1,000 images in each PDF.
  const batchSize = 1000;
  let bytes: Uint8Array | undefined;
  for (let start = 0; start < pictures.length; start += batchSize) {
    const batch = pictures.slice(start, start + batchSize);
    const blob = await jpegPagesToPdf(batch, signal, "A page could not be saved as PDF.");
    const next = new Uint8Array(await blob.arrayBuffer());
    signal.throwIfAborted();
    const prior = bytes;
    bytes = prior ? withDocument(engine, prior, (first) => withDocument(engine, next, (second) =>
      engine.write([...choices(first, start), ...choices(second, batch.length)]))) : next;
  }
  if (!bytes) throw new Error("There are no pages to save.");
  return bytes;
}

async function organizeRedaction(engine: PdfEditEngine, request: RedactRequest, total: number,
  pictures: Map<number, Picture>, signal: AbortSignal) {
  const order = [...pictures.keys()].sort((a, b) => a - b);
  const pictureBytes = await packPictures(engine, order.map((page) => pictures.get(page)!), signal);
  const all = order.length === total;
  const original = all ? undefined : new Uint8Array(await request.file.arrayBuffer());
  signal.throwIfAborted();
  const sorted = withDocument(engine, pictureBytes, (pictureDocument) => {
    if (engine.pages(pictureDocument) !== order.length) throw new Error("A picture page is missing.");
    if (!original) return engine.write(choices(pictureDocument, total));
    return withDocument(engine, original, (originalDocument) => {
      if (engine.pages(originalDocument) !== total) throw new Error("The PDF's pages could not be checked.");
      const pages = choices(originalDocument, total);
      for (const [page, originalIndex] of order.entries()) {
        pages[originalIndex] = { document: pictureDocument, page };
      }
      // Organize keeps the first source's catalog. Use the picture-only source first,
      // then restore the order using the resulting document as the sole source.
      const firstPicture = pages.splice(order[0], 1)[0];
      return engine.write([firstPicture, ...pages]);
    }, request.password);
  });
  const firstAt = order[0];
  const inOrder = firstAt === 0 ? sorted : withDocument(engine, sorted, (document) => {
    const pages: PageChoice[] = choices(document, total);
    pages.splice(firstAt, 0, pages.shift()!);
    return engine.write(pages);
  });
  return engine.removeDetails(inOrder, { thumbnails: true }).bytes;
}

export async function redactPdf(request: RedactRequest, { signal, progress }: Progress,
  loadEditor: (signal: AbortSignal) => Promise<PdfEditEngine>): Promise<RedactReply> {
  const started = performance.now();
  if (request.file.size > maxRedactBytes) throw new Error("Choose a PDF up to 100 MB.");
  const pictures = new Map<number, Picture>();
  async function draw(choose: (total: number) => ReturnType<typeof redactPlan>, from: number, to: number) {
    try {
      return await withPdf(request.file, request.password, signal, async (engine, total) => {
        const plan = choose(total);
        const missing = plan.pictures.filter((page) => !pictures.has(page));
        for (const [index, page] of missing.entries()) {
          signal.throwIfAborted();
          pictures.set(page, await pictureOf(engine, page, plan.boxes.get(page) ?? []));
          progress(from + (to - from) * (index + 1) / missing.length);
        }
        return total;
      });
    } finally {
      closePdf();
    }
  }
  const total = await draw((pages) => redactPlan(pages, request.boxes, request.allPictures), 0, 0.55);
  const editor = await loadEditor(signal);
  let fallback = false;
  let bytes: Uint8Array | undefined;
  if (pictures.size < total) {
    try {
      const mixed = await organizeRedaction(editor, request, total, pictures, signal);
      // Flattening annotations could draw their values onto a page. Keep only pages
      // whose copied objects can be checked as page drawing data.
      if (canKeepPdfPages(mixed, total, new Set(pictures.keys()))) bytes = mixed;
    } catch {
      signal.throwIfAborted();
    }
    if (!bytes) {
      fallback = true;
      await draw((pages) => redactPlan(pages, request.boxes, true), 0.55, 0.85);
    }
  }
  bytes ??= await organizeRedaction(editor, request, total, pictures, signal);
  const blob = pdfBlob(bytes);
  progress(0.9);
  try {
    await withPdf(blob, undefined, signal, (engine, pages) => {
      if (pages !== total) throw new Error();
      for (const [page, { box }] of pictures) {
        signal.throwIfAborted();
        const { width, height } = engine.pageSize(page);
        if (Math.abs(Math.round(width * 100) - box.pageWidth) > 1 ||
          Math.abs(Math.round(height * 100) - box.pageHeight) > 1 ||
          engine.pageText(page).length) throw new Error();
      }
    });
  } catch {
    signal.throwIfAborted();
    throw new Error("The new PDF could not be checked. No download was made.");
  } finally {
    closePdf();
  }
  progress(1);
  return { blob, pages: total, milliseconds: performance.now() - started, allPictures: pictures.size === total, fallback };
}
