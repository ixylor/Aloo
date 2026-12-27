import { readImageSize } from "../lib/image-header";
import { fitDimensions } from "../lib/target-size";
import type { CropRect } from "../tools/shared/crop-frame";
import { maxBytes, type ImageFormat } from "../tools/compress-image/types";

async function imageHeader(file: File, signal: AbortSignal, byteLimit: number) {
  if (file.size > byteLimit) throw new Error(`Choose an image of ${byteLimit / 1024 ** 2} MB or less.`);
  const bytes = new Uint8Array(await file.slice(0, 64 * 1024).arrayBuffer());
  signal.throwIfAborted();
  let header = readImageSize(bytes);
  // A JPG can have comments or other details ahead of its dimensions.
  if (!header && bytes[0] === 0xff && bytes[1] === 0xd8 && file.size > bytes.length) {
    header = readImageSize(new Uint8Array(await file.arrayBuffer()));
    signal.throwIfAborted();
  }
  if (!header) throw new Error("This image could not be opened. Try a JPG, PNG, WebP, GIF, or BMP image.");
  checkPixelCount(header.width, header.height);
  return header;
}

export async function openImage(file: File, signal: AbortSignal, byteLimit?: number) {
  return (await decodeImage(file, signal, byteLimit)).bitmap;
}

export async function decodeImage(file: File, signal: AbortSignal, byteLimit = maxBytes) {
  const header = await imageHeader(file, signal, byteLimit);
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error("This image could not be opened. Try another image.");
  }
  try {
    signal.throwIfAborted();
    checkPixelCount(bitmap.width, bitmap.height);
    return { bitmap, type: header.type, header };
  } catch (error) {
    bitmap.close();
    throw error;
  }
}

export async function openEditableImage(file: File, signal: AbortSignal) {
  const { bitmap, type } = await decodeImage(file, signal);
  if (type === "bmp" || type === "gif") {
    bitmap.close();
    throw new Error("Choose a JPG, PNG, or WebP image.");
  }
  return { bitmap, type };
}

export function drawImagePreview(bitmap: ImageBitmap | OffscreenCanvas, type: ImageFormat,
  bounds = { maxWidth: 480, maxHeight: 360 }) {
  const { width, height } = bitmap;
  const size = fitDimensions(width, height, bounds);
  const canvas = new OffscreenCanvas(size.width, size.height);
  const context = canvas.getContext("2d", { alpha: type !== "image/jpeg" });
  if (!context) throw new Error("This browser cannot prepare the preview.");
  context.imageSmoothingQuality = "high";
  if (type === "image/jpeg") {
    context.fillStyle = "#fff";
    context.fillRect(0, 0, size.width, size.height);
  }
  context.drawImage(bitmap, 0, 0, size.width, size.height);
  return { canvas, context };
}

export async function imagePreview(bitmap: ImageBitmap | OffscreenCanvas, type: ImageFormat,
  bounds?: { maxWidth: number; maxHeight: number }) {
  const { width, height } = bitmap;
  const { canvas } = drawImagePreview(bitmap, type, bounds);
  try {
    return { width, height, blob: await encodeCanvas(canvas, type, 0.86) };
  } finally {
    canvas.width = canvas.height = 1;
  }
}

export async function saveEditedImage(
  bitmap: ImageBitmap, type: "jpeg" | "png" | "webp", width: number, height: number, crop?: CropRect,
) {
  return saveImage(bitmap, `image/${type}`, width, height, crop,
    unsupportedOriginal);
}

const unsupportedOriginal = "This browser cannot save the original file type. Try another browser.";

export function editedImageFormat(type: Awaited<ReturnType<typeof decodeImage>>["type"]) {
  if (type === "jpeg") return { output: "image/jpeg", extension: "jpg" } as const;
  if (type === "webp") return { output: "image/webp", extension: "webp" } as const;
  return { output: "image/png", extension: "png" } as const;
}

export function saveEditedCanvas(canvas: OffscreenCanvas, type: ImageFormat) {
  return saveImageCanvas(canvas, type, unsupportedOriginal);
}

// How much detail each format keeps when saving. AVIF looks as good at a lower number.
const saveQuality: Partial<Record<ImageFormat | "image/avif", number>> = {
  "image/jpeg": 0.92, "image/webp": 0.9, "image/avif": 0.65,
};

export async function saveImage(
  bitmap: ImageBitmap, type: ImageFormat | "image/avif", width: number, height: number,
  crop?: CropRect, unsupported?: string,
) {
  const canvas = resizeCanvas(bitmap, width, height, type !== "image/jpeg", crop).canvas as OffscreenCanvas;
  return saveImageCanvas(canvas, type, unsupported);
}

export async function saveImageCanvas(canvas: OffscreenCanvas, type: ImageFormat | "image/avif", unsupported?: string) {
  try {
    return await encodeCanvas(canvas, type, saveQuality[type] ?? 0.92, unsupported);
  } finally {
    canvas.width = canvas.height = 1;
  }
}

export function resizeCanvas(
  bitmap: ImageBitmap,
  width: number,
  height: number,
  alpha: boolean,
  crop = { x: 0, y: 0, width: bitmap.width, height: bitmap.height },
) {
  let source: ImageBitmap | OffscreenCanvas = bitmap;
  function draw(w: number, h: number) {
    const canvas = new OffscreenCanvas(w, h);
    const context = canvas.getContext("2d", { alpha });
    if (!context) throw new Error("This browser cannot prepare an image of this size.");
    context.imageSmoothingQuality = "high";
    if (!alpha) {
      context.fillStyle = "#fff";
      context.fillRect(0, 0, w, h);
    }
    context.drawImage(source, crop.x, crop.y, crop.width, crop.height, 0, 0, w, h);
    if (source instanceof OffscreenCanvas) source.width = source.height = 1;
    return context;
  }

  while (crop.width > width * 2 || crop.height > height * 2) {
    const stepWidth = Math.min(crop.width, Math.max(width, Math.ceil(crop.width / 2)));
    const stepHeight = Math.min(crop.height, Math.max(height, Math.ceil(crop.height / 2)));
    source = draw(stepWidth, stepHeight).canvas as OffscreenCanvas;
    crop = { x: 0, y: 0, width: stepWidth, height: stepHeight };
  }
  return draw(width, height);
}

function checkPixelCount(width: number, height: number) {
  const pixels = width * height;
  if (pixels > 32_000_000) {
    throw new Error(`This photo is too large (${Math.ceil(pixels / 1_000_000)} megapixels). The limit is 32 megapixels.`);
  }
}

export async function encodeCanvas(canvas: OffscreenCanvas, type: ImageFormat | "image/avif", quality: number,
  unsupported = "This browser cannot save that file type. Choose another format.") {
  const blob = await canvas.convertToBlob({ type, quality });
  if (blob.type !== type) throw new Error(unsupported);
  return blob;
}

