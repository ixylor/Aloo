import { readImageSize } from "../lib/image-header";
import { maxBytes, type ImageFormat } from "../tools/compress-image/types";

export async function openImage(file: File, signal: AbortSignal) {
  if (file.size > maxBytes) throw new Error("Choose an image of 25 MB or less.");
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
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error("This image could not be opened. Try another image.");
  }
  try {
    signal.throwIfAborted();
    checkPixelCount(bitmap.width, bitmap.height);
    return bitmap;
  } catch (error) {
    bitmap.close();
    throw error;
  }
}

function checkPixelCount(width: number, height: number) {
  const pixels = width * height;
  if (pixels > 32_000_000) {
    throw new Error(`This photo is too large (${Math.ceil(pixels / 1_000_000)} megapixels). The limit is 32 megapixels.`);
  }
}

export async function encodeCanvas(canvas: OffscreenCanvas, type: ImageFormat, quality: number) {
  const blob = await canvas.convertToBlob({ type, quality });
  if (blob.type !== type) throw new Error("This browser cannot save that file type. Choose another format.");
  return blob;
}

