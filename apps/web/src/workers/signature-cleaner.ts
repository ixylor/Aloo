/// <reference lib="webworker" />

import { serveTasks, type TaskContext } from "../../../../packages/worker-runtime/src/index";
import { cleanInk, type InkBox } from "../lib/ink";
import { fitDimensions } from "../lib/target-size";
import { cleanerLimits, type CleanerRequest, type CleanerResult } from "../tools/signature-cleaner/settings";
import { encodeFormJpeg } from "./form-jpeg";
import { encodeCanvas, imagePreview, openImage } from "./image";
import { serial } from "./photo-tasks";

const maxPhotoSide = 2400;
let source: OffscreenCanvas | undefined;
let cleaned: ReturnType<typeof cleanPhoto> | undefined;

function release(canvas?: OffscreenCanvas) {
  if (canvas) canvas.width = canvas.height = 1;
}

function drawing(width: number, height: number, alpha = true) {
  const context = new OffscreenCanvas(width, height).getContext("2d", { alpha });
  if (!context) throw new Error("This browser could not prepare the photo.");
  context.imageSmoothingQuality = "high";
  return context;
}

async function open(file: File, { signal }: TaskContext) {
  release(source);
  release(cleaned?.canvas);
  source = cleaned = undefined;
  const bitmap = await openImage(file, signal);
  let canvas: OffscreenCanvas;
  try {
    const { width, height } = fitDimensions(bitmap.width, bitmap.height, {
      maxWidth: maxPhotoSide, maxHeight: maxPhotoSide,
    });
    const context = drawing(width, height);
    context.drawImage(bitmap, 0, 0, width, height);
    canvas = context.canvas;
  } finally {
    bitmap.close();
  }
  try {
    const preview = await imagePreview(canvas, "image/png");
    signal.throwIfAborted();
    source = canvas;
    return preview;
  } finally {
    if (source !== canvas) release(canvas);
  }
}

function cleanPhoto(photo: OffscreenCanvas, request: CleanerRequest, key: string) {
  const { turns } = request;
  const sideways = turns % 2 === 1;
  const width = sideways ? photo.height : photo.width;
  const height = sideways ? photo.width : photo.height;
  const context = drawing(width, height);
  try {
    context.translate(width / 2, height / 2);
    context.rotate(turns * Math.PI / 2);
    context.drawImage(photo, -photo.width / 2, -photo.height / 2);
    const pixels = context.getImageData(0, 0, width, height);
    const { data, box } = cleanInk(pixels, request);
    if (box) {
      pixels.data.set(data);
      context.putImageData(pixels, 0, 0);
    } else {
      release(context.canvas);
    }
    const pngs = new Map<boolean, Blob>();
    return { key, canvas: context.canvas, box, pngs };
  } catch (error) {
    release(context.canvas);
    throw error;
  }
}

function cutBox(canvas: OffscreenCanvas, box: InkBox, cut: boolean): InkBox {
  if (!cut) return { x: 0, y: 0, width: canvas.width, height: canvas.height };
  const margin = Math.max(2, Math.ceil(Math.max(box.width, box.height) * 0.025));
  const x = Math.max(0, box.x - margin);
  const y = Math.max(0, box.y - margin);
  return {
    x, y,
    width: Math.min(canvas.width, box.x + box.width + margin) - x,
    height: Math.min(canvas.height, box.y + box.height + margin) - y,
  };
}

async function savePng(canvas: OffscreenCanvas, { x, y, width, height }: InkBox) {
  if (width === canvas.width && height === canvas.height) return encodeCanvas(canvas, "image/png", 1);
  const context = drawing(width, height);
  try {
    context.drawImage(canvas, x, y, width, height, 0, 0, width, height);
    return await encodeCanvas(context.canvas, "image/png", 1);
  } finally {
    release(context.canvas);
  }
}

async function render(request: CleanerRequest, task: TaskContext): Promise<CleanerResult | null> {
  if (!source) throw new Error("Choose the photo again.");
  const limits = cleanerLimits(request);
  const { kind, strength, color, turns, width, height, cut } = request;
  const key = `${kind}:${strength}:${color}:${turns}`;
  if (cleaned?.key !== key) {
    release(cleaned?.canvas);
    cleaned = undefined;
    cleaned = cleanPhoto(source, request, key);
  }
  const { canvas, box, pngs } = cleaned;
  if (!box) return null;
  const crop = cutBox(canvas, box, cut);
  const scale = Math.min(width / crop.width, height / crop.height);
  const fittedWidth = Math.max(1, Math.round(crop.width * scale));
  const fittedHeight = Math.max(1, Math.round(crop.height * scale));
  const context = drawing(width, height, false);
  try {
    context.fillStyle = "#fff";
    context.fillRect(0, 0, width, height);
    context.drawImage(canvas, crop.x, crop.y, crop.width, crop.height,
      Math.floor((width - fittedWidth) / 2), Math.floor((height - fittedHeight) / 2), fittedWidth, fittedHeight);
    const { blob: jpg, hitTarget } = await encodeFormJpeg(context.canvas, limits, task);
    if (!hitTarget) {
      throw new Error("The JPG could not fit this size range. Try a larger file size or smaller pixel dimensions.");
    }
    const png = pngs.get(cut) ?? await savePng(canvas, crop);
    task.signal.throwIfAborted();
    pngs.set(cut, png);
    return { jpg, png };
  } finally {
    release(context.canvas);
  }
}

serveTasks<{ open: File; render: CleanerRequest }>(self as unknown as DedicatedWorkerGlobalScope, {
  open: serial(open),
  render: serial(render),
});
