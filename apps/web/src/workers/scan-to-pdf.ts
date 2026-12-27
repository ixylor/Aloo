/// <reference lib="webworker" />

import { serveTasks, type TaskContext } from "../../../../packages/worker-runtime/src/index";
import { pageLayout, type PageBox } from "../lib/pdf-layout";
import { cleanPage, findPage } from "../lib/scan";
import { fitDimensions } from "../lib/target-size";
import { isWholePhoto, warp, wholePhoto, type Corners, type Point } from "../lib/warp";
import { maxScanPages, type OpenedScan, type ScanInput, type ScanPage, type ScanRequest } from "../tools/scan-to-pdf/types";
import { encodeCanvas, imagePreview, openImage } from "./image";
import { jpegPagesToPdf } from "./pdf-engine";
import { drawTurned, serial } from "./photo-tasks";

const fullDpi = 200;
const cacheBudget = 48 * 1024 ** 2;
const cache = new Map<number, { key: string; jpeg: Blob; width: number; height: number }>();
let cacheBytes = 0;

function evict(id: number) {
  const entry = cache.get(id);
  if (!entry) return;
  cacheBytes -= entry.jpeg.size;
  cache.delete(id);
}

function canvasContext(width: number, height: number) {
  const context = new OffscreenCanvas(width, height).getContext("2d", { alpha: false });
  if (!context) throw new Error("This browser could not prepare the photo.");
  context.imageSmoothingQuality = "high";
  context.fillStyle = "#fff";
  context.fillRect(0, 0, width, height);
  return context;
}

function clear(canvas: OffscreenCanvas) {
  canvas.width = canvas.height = 1;
}

function scaleCorners(corners: Corners, x: number, y: number): Corners {
  const scale = (p: Point) => ({ x: p.x * x, y: p.y * y });
  return [scale(corners[0]), scale(corners[1]), scale(corners[2]), scale(corners[3])];
}

/** Moves found corners in by a pixel or two of the small copy, so no line of the table is left at the edges. */
function insetCorners(corners: Corners): Corners {
  const x = corners.reduce((sum, p) => sum + p.x, 0) / 4, y = corners.reduce((sum, p) => sum + p.y, 0) / 4;
  const inset = (p: Point) => ({ x: p.x + 1.5 * Math.sign(x - p.x), y: p.y + 1.5 * Math.sign(y - p.y) });
  return [inset(corners[0]), inset(corners[1]), inset(corners[2]), inset(corners[3])];
}

function pagePixels(width: number, height: number) {
  const box = pageLayout(width, height, { size: "a4", turn: "auto", margin: "none" });
  return fitDimensions(width, height, {
    maxWidth: Math.max(1, Math.floor(box.width * fullDpi / 7200)),
    maxHeight: Math.max(1, Math.floor(box.height * fullDpi / 7200)),
  });
}

function straighten(bitmap: ImageBitmap, { turns, corners }: ScanPage) {
  const width = turns % 2 ? bitmap.height : bitmap.width;
  const height = turns % 2 ? bitmap.width : bitmap.height;
  const [a, b, c, d] = corners;
  const length = (p: Point, q: Point) => Math.hypot(p.x - q.x, p.y - q.y);
  const naturalWidth = Math.max(1, Math.round((length(a, b) + length(d, c)) / 2));
  const naturalHeight = Math.max(1, Math.round((length(a, d) + length(b, c)) / 2));
  const size = pagePixels(naturalWidth, naturalHeight);
  const target = canvasContext(size.width, size.height);
  try {
    if (isWholePhoto(corners, width, height)) {
      drawTurned(target, bitmap, turns, size.width / 2, size.height / 2, Math.min(size.width / width, size.height / height));
      return target.canvas;
    }
    const scale = Math.min(1, 4096 / Math.max(width, height), Math.sqrt(6_000_000 / (width * height)));
    const source = canvasContext(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)));
    try {
      const { width: w, height: h } = source.canvas;
      drawTurned(source, bitmap, turns, w / 2, h / 2, scale);
      const adjusted = scaleCorners(corners, w / width, h / height);
      const pixels = target.createImageData(size.width, size.height);
      pixels.data.set(warp(source.getImageData(0, 0, w, h), adjusted, size.width, size.height));
      target.putImageData(pixels, 0, 0);
      return target.canvas;
    } finally {
      clear(source.canvas);
    }
  } catch (error) {
    clear(target.canvas);
    throw error;
  }
}

function cacheKey({ turns, corners }: ScanPage) {
  return JSON.stringify([turns, corners]);
}

async function preparePage(bitmap: ImageBitmap, page: ScanPage, signal: AbortSignal, preview: boolean) {
  let canvas: OffscreenCanvas;
  try {
    canvas = straighten(bitmap, page);
  } finally {
    bitmap.close();
  }
  try {
    const jpeg = await encodeCanvas(canvas, "image/jpeg", .96);
    signal.throwIfAborted();
    const entry = { key: cacheKey(page), jpeg, width: canvas.width, height: canvas.height };
    evict(page.id);
    for (const id of cache.keys()) {
      if (cacheBytes + jpeg.size <= cacheBudget) break;
      evict(id);
    }
    if (jpeg.size <= cacheBudget) {
      cache.set(page.id, entry);
      cacheBytes += jpeg.size;
    }
    const thumbnail = preview ? (await imagePreview(canvas, "image/jpeg")).blob : undefined;
    signal.throwIfAborted();
    return { entry, thumbnail };
  } finally {
    clear(canvas);
  }
}

function detect(bitmap: ImageBitmap) {
  const size = fitDimensions(bitmap.width, bitmap.height, { maxWidth: 480, maxHeight: 480 });
  const sample = canvasContext(size.width, size.height);
  try {
    sample.drawImage(bitmap, 0, 0, size.width, size.height);
    const corners = findPage(sample.getImageData(0, 0, size.width, size.height));
    return corners && scaleCorners(insetCorners(corners), bitmap.width / size.width, bitmap.height / size.height);
  } finally {
    clear(sample.canvas);
  }
}

async function inspect(input: ScanInput, { signal }: TaskContext): Promise<OpenedScan> {
  const bitmap = await openImage(input.file, signal);
  try {
    const corners = detect(bitmap);
    const { width, height, blob: original } = await imagePreview(bitmap, "image/jpeg", { maxWidth: 900, maxHeight: 900 });
    signal.throwIfAborted();
    const { thumbnail } = await preparePage(bitmap, { ...input, turns: 0, corners: corners ?? wholePhoto(width, height) }, signal, true);
    return { width, height, original, preview: thumbnail!, corners };
  } finally {
    bitmap.close();
  }
}

async function getPage(page: ScanPage, signal: AbortSignal) {
  const entry = cache.get(page.id);
  if (entry?.key === cacheKey(page)) {
    cache.delete(page.id);
    cache.set(page.id, entry);
    return entry;
  }
  return (await preparePage(await openImage(page.file, signal), page, signal, false)).entry;
}

async function preview(page: ScanPage, { signal }: TaskContext) {
  const entry = await getPage(page, signal);
  const bitmap = await createImageBitmap(entry.jpeg);
  try {
    signal.throwIfAborted();
    return (await imagePreview(bitmap, "image/jpeg")).blob;
  } finally {
    bitmap.close();
  }
}

async function encodePage(page: ScanPage, request: ScanRequest, dpi: number, quality: number, signal: AbortSignal) {
  const entry = await getPage(page, signal);
  // Keep the PDF's page dimensions fixed when reducing picture resolution.
  const ownScale = request.size === "fit" ? 96 / fullDpi : 1;
  const box = pageLayout(Math.max(1, entry.width * ownScale), Math.max(1, entry.height * ownScale),
    { size: request.size, turn: "auto", margin: "none" });
  const { width, height } = fitDimensions(entry.width, entry.height, {
    maxWidth: Math.max(1, Math.floor(box.width * dpi / 7200)),
    maxHeight: Math.max(1, Math.floor(box.height * dpi / 7200)),
  });
  const bitmap = await createImageBitmap(entry.jpeg);
  let context: OffscreenCanvasRenderingContext2D | undefined;
  try {
    try {
      signal.throwIfAborted();
      context = canvasContext(width, height);
      context.drawImage(bitmap, 0, 0, width, height);
    } finally {
      bitmap.close();
    }
    if (request.look !== "colour") {
      const pixels = context.getImageData(0, 0, width, height);
      pixels.data.set(cleanPage(pixels, request.look));
      context.putImageData(pixels, 0, 0);
    }
    const jpeg = await encodeCanvas(context.canvas, "image/jpeg", quality);
    return { jpeg, box };
  } finally {
    if (context) clear(context.canvas);
  }
}

async function render(request: ScanRequest, { signal, progress }: TaskContext) {
  if (!request.pages.length || request.pages.length > maxScanPages) throw new Error("Choose 1 to 50 photos.");
  const { limit } = request;
  const ids = new Set(request.pages.map(({ id }) => id));
  for (const id of cache.keys()) if (!ids.has(id)) evict(id);
  const attempts = limit === undefined ? [[fullDpi, .90]] :
    [[fullDpi, .90], [fullDpi, .72], [fullDpi, .54], [fullDpi, .35], [150, .45], [120, .45], [90, .45], [90, .35]];
  for (const [dpi, quality] of attempts) {
    const pages: { jpeg: Blob; box: PageBox }[] = [];
    let bytes = 0;
    for (const page of request.pages) {
      signal.throwIfAborted();
      const encoded = await encodePage(page, request, dpi, quality, signal);
      signal.throwIfAborted();
      bytes += encoded.jpeg.size;
      if (limit !== undefined && bytes > limit) break;
      pages.push(encoded);
      progress(pages.length / request.pages.length);
    }
    if (pages.length !== request.pages.length) continue;
    const pdf = await jpegPagesToPdf(pages, signal, "A page could not be saved as PDF.");
    if (limit === undefined || pdf.size <= limit) return pdf;
  }
  throw new Error("This PDF could not be made this small. Use fewer pages or a larger limit.");
}

serveTasks<{ inspect: ScanInput; preview: ScanPage; render: ScanRequest }>(self as unknown as DedicatedWorkerGlobalScope, {
  inspect: serial(inspect),
  preview: serial(preview),
  render: serial(render),
});
