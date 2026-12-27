import type { TaskContext } from "../../../../packages/worker-runtime/src/index";
import { createAdjustment, type Adjustments } from "../lib/adjust";
import { decodeImage, drawImagePreview, editedImageFormat, saveEditedCanvas } from "./image";

export type AdjustRequest = { file: File; settings: Adjustments };
export type AdjustedPhoto = Awaited<ReturnType<typeof saveAdjustment>>;

let previewSource: { pixels: ImageData; scale: number; width: number; height: number } | undefined;

export async function openAdjustPreview(file: File, { signal }: TaskContext) {
  const { bitmap } = await decodeImage(file, signal);
  const { width, height } = bitmap;
  let drawn: ReturnType<typeof drawImagePreview>;
  try {
    drawn = drawImagePreview(bitmap, "image/png", { maxWidth: 800, maxHeight: 800 });
  } finally {
    bitmap.close();
  }
  const { canvas, context } = drawn;
  try {
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
    const blob = await canvas.convertToBlob({ type: "image/png" });
    signal.throwIfAborted();
    const scale = Math.max(pixels.width, pixels.height) / Math.max(width, height);
    previewSource = { pixels, scale, width, height };
    return blob;
  } finally {
    canvas.width = canvas.height = 1;
  }
}

export async function previewAdjustment(settings: Adjustments) {
  if (!previewSource) throw new Error("This photo could not be previewed.");
  const { pixels: { data, width, height }, scale } = previewSource;
  const { apply } = createAdjustment(previewSource.width, previewSource.height, settings, scale);
  const canvas = new OffscreenCanvas(width, height);
  try {
    const context = canvas.getContext("2d");
    if (!context) throw new Error("This browser cannot prepare the preview.");
    context.putImageData(new ImageData(apply(data, width, height), width, height), 0, 0);
    return await canvas.convertToBlob({ type: "image/png" });
  } finally {
    canvas.width = canvas.height = 1;
  }
}

export async function saveAdjustment({ file, settings }: AdjustRequest, { signal }: TaskContext) {
  const { bitmap, type } = await decodeImage(file, signal);
  const { width, height } = bitmap;
  const { output, extension } = editedImageFormat(type);
  let canvas: OffscreenCanvas | undefined;
  try {
    canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext("2d", { alpha: output !== "image/jpeg", willReadFrequently: true });
    if (!context) throw new Error("This browser cannot prepare an image of this size.");
    try {
      context.drawImage(bitmap, 0, 0);
    } finally {
      bitmap.close();
    }

    const { overlap, apply } = createAdjustment(width, height, settings);
    // Run along the long side so the cross-section uses as few pixels as possible.
    // Read the next strip before writing the last one, keeping its overlap original.
    const across = width > height;
    const length = across ? width : height;
    const step = Math.max(96, overlap);
    let pending: { pixels: ImageData; start: number; inset: number; count: number } | undefined;
    function writeStrip() {
      if (!pending) return;
      const { pixels, start, inset, count } = pending;
      context!.putImageData(pixels, across ? start - inset : 0, across ? 0 : start - inset,
        across ? inset : 0, across ? 0 : inset, across ? count : width, across ? height : count);
      pending = undefined;
    }
    for (let start = 0; start < length; start += step) {
      signal.throwIfAborted();
      const count = Math.min(step, length - start);
      const from = Math.max(0, start - overlap);
      const span = Math.min(length, start + count + overlap) - from;
      const pixels = context.getImageData(across ? from : 0, across ? 0 : from,
        across ? span : width, across ? height : span);
      writeStrip();
      pending = {
        pixels: new ImageData(apply(pixels.data, pixels.width, pixels.height), pixels.width, pixels.height),
        start, inset: start - from, count,
      };
    }
    writeStrip();
    return { blob: await saveEditedCanvas(canvas, output), extension };
  } finally {
    bitmap.close();
    if (canvas) canvas.width = canvas.height = 1;
  }
}
