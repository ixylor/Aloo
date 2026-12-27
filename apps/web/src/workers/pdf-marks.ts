/// <reference lib="webworker" />
/**
 * Pictures for PDF watermarks, made in the PDF worker: a chosen picture read with the browser's
 * decoder, or text in any script (Hindi, accented letters) drawn with the device's fonts.
 */
import type { StampPicture } from "../../../../engines/pdfedit/js/pdfedit";

/** Longest side of a watermark picture, in pixels. */
const maxSide = 2000;
/** Pixels per point for text drawn as a picture (about 300 DPI), and the widest such picture. */
const textScale = 4;
const maxTextPixels = 8000;
const fonts = `system-ui, "Segoe UI", "Nirmala UI", "Noto Sans Devanagari", "Noto Sans", Roboto, sans-serif`;

function context(canvas: OffscreenCanvas) {
  const drawing = canvas.getContext("2d", { willReadFrequently: true });
  if (!drawing) throw new Error("This browser cannot draw the watermark.");
  return drawing;
}

/** Solid pictures become a JPEG (small); see-through ones keep their pixels and see-through parts. */
async function asPicture(canvas: OffscreenCanvas): Promise<StampPicture> {
  const { width, height } = canvas;
  const pixels = new Uint8Array(context(canvas).getImageData(0, 0, width, height).data.buffer);
  let solid = true;
  for (let i = 3; i < pixels.length && solid; i += 4) solid = pixels[i] === 255;
  if (!solid) return { kind: "rgba", width, height, pixels };
  const jpeg = new Uint8Array(await (await canvas.convertToBlob({ type: "image/jpeg", quality: 0.92 })).arrayBuffer());
  return { kind: "jpeg", width, height, components: 3, bytes: jpeg };
}

/** Reads a JPG, PNG or WebP picture (turned the way it is shown) for a watermark. */
export async function pictureFromFile(file: Blob): Promise<StampPicture> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error("This picture could not be read. Use a JPG, PNG or WebP picture.");
  }
  try {
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = new OffscreenCanvas(width, height);
    context(canvas).drawImage(bitmap, 0, 0, width, height);
    return await asPicture(canvas);
  } finally {
    bitmap.close();
  }
}

/**
 * Draws `text` at `size` points in `colour` as a see-through picture. Returns it with its width
 * in points, so it is as big on the page as the same text in a font would be.
 */
export async function textPicture(text: string, size: number, colour: string) {
  let scale = textScale;
  const font = (pixels: number) => `${pixels}px ${fonts}`;
  const probe = context(new OffscreenCanvas(1, 1));
  probe.font = font(size * scale);
  const measured = probe.measureText(text);
  const across = Math.ceil(measured.width) + 2;
  if (across > maxTextPixels) scale *= maxTextPixels / across;
  const fontPixels = size * scale;
  probe.font = font(fontPixels);
  const metrics = probe.measureText(text);
  const ascent = Math.max(metrics.actualBoundingBoxAscent, fontPixels * 0.75);
  const descent = Math.max(metrics.actualBoundingBoxDescent, fontPixels * 0.25);
  const pad = Math.ceil(fontPixels * 0.05);
  const width = Math.max(1, Math.ceil(metrics.width) + pad * 2);
  const height = Math.max(1, Math.ceil(ascent + descent) + pad * 2);
  const canvas = new OffscreenCanvas(width, height);
  const drawing = context(canvas);
  drawing.font = font(fontPixels);
  drawing.fillStyle = colour;
  drawing.textBaseline = "alphabetic";
  drawing.fillText(text, pad, pad + ascent);
  return { picture: await asPicture(canvas), width: width / scale };
}
