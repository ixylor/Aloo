import { matteSize } from "../lib/person-matte";
import type { CropRect } from "../tools/shared/crop-frame";
import { loadMask } from "./mask-engine";
import { maskSources, wholePersonMask } from "./mask-sources";

type Colour = readonly [number, number, number];
export const white: Colour = [255, 255, 255];
export const lightBlue: Colour = [205, 230, 250];

export interface PersonMask {
  mask: Uint8Array;
  width: number;
  height: number;
}

/** Only ask the finder for the whole photo. Keep just its small, single-channel mask. */
export async function findPhotoPerson(photo: ImageBitmap, signal: AbortSignal, progress: (value: number) => void):
  Promise<{ person: PersonMask } | { unavailable: string }> {
  const size = matteSize(photo.width, photo.height);
  const canvas = new OffscreenCanvas(size.width, size.height);
  const draw = canvas.getContext("2d");
  if (!draw) throw new Error("Could not prepare this photo.");
  draw.imageSmoothingQuality = "high";
  draw.drawImage(photo, 0, 0, size.width, size.height);
  const { data } = draw.getImageData(0, 0, size.width, size.height);
  canvas.width = canvas.height = 1;
  const result = await wholePersonMask(data, size, signal, progress).catch(() => {
    signal.throwIfAborted();
    throw new Error("Could not find the person. Try another photo.");
  });
  if ("unavailable" in result) return result;
  let subject = 0;
  for (const alpha of result.mask) if (alpha >= 128) subject++;
  if (subject < result.mask.length * 0.01) throw new Error("No person was found. Try another photo.");
  if (subject > result.mask.length * 0.99) {
    throw new Error("Could not separate the person from the background. Try another photo.");
  }
  return { person: { mask: result.mask, width: size.width, height: size.height } };
}

function cropMask(person: PersonMask, crop: CropRect, photoWidth: number, photoHeight: number): PersonMask {
  const { mask, width, height } = person;
  if (crop.width === photoWidth && crop.height === photoHeight) return person;
  const sx = crop.width * width / photoWidth, sy = crop.height * height / photoHeight;
  const x = crop.x * width / photoWidth, y = crop.y * height / photoHeight;
  const w = Math.max(1, Math.ceil(sx)), h = Math.max(1, Math.ceil(sy));
  const out = new Uint8Array(w * h);
  // Align sample centres with the same fractional crop used for the photo.
  for (let row = 0; row < h; row++) {
    const v = Math.max(0, Math.min(height - 1, y + (row + 0.5) * sy / h - 0.5));
    const top = Math.floor(v), bottom = Math.min(height - 1, top + 1);
    for (let col = 0; col < w; col++) {
      const u = Math.max(0, Math.min(width - 1, x + (col + 0.5) * sx / w - 0.5));
      const left = Math.floor(u), right = Math.min(width - 1, left + 1);
      const a = mask[top * width + left] * (1 - (u - left)) + mask[top * width + right] * (u - left);
      const b = mask[bottom * width + left] * (1 - (u - left)) + mask[bottom * width + right] * (u - left);
      out[row * w + col] = Math.round(a + (b - a) * (v - top));
    }
  }
  return { mask: out, width: w, height: h };
}

// The plain tool can remove several colours from a border. For a form photo,
// require a single consistent backdrop before applying that guess automatically.
function hasPlainBorder({ data, width, height }: ImageData, colours: Colour[]) {
  const step = Math.max(1, Math.floor((width + height) / 256));
  const border: number[] = [];
  for (let x = 0; x < width; x += step) border.push(x, (height - 1) * width + x);
  for (let y = step; y < height - 1; y += step) border.push(y * width, y * width + width - 1);
  return colours.some(([r, g, b]) => border.filter((pixel) => {
    const i = pixel * 4;
    return Math.max(Math.abs(data[i] - r), Math.abs(data[i + 1] - g), Math.abs(data[i + 2] - b)) <= 10;
  }).length >= border.length * 0.6);
}

/** Returns false for a busy backdrop. A supplied mask is reused for all edits to that photo. */
export async function paintPhotoBackground(draw: OffscreenCanvasRenderingContext2D, target: Colour,
  crop: CropRect, photo: ImageBitmap, person: PersonMask | undefined, signal: AbortSignal) {
  const engine = await loadMask(signal);
  signal.throwIfAborted();
  const { width, height } = draw.canvas;
  const pixels = draw.getImageData(0, 0, width, height);
  const session = engine.openSession(pixels.data, width, height);
  try {
    if (person) {
      const { mask, width, height } = cropMask(person, crop, photo.width, photo.height);
      session.setBase(mask, width, height);
    } else {
      const found = await maskSources.plain!(session, { source: "plain", tolerance: 20, smooth: true }, signal);
      if (!found || !hasPlainBorder(pixels, session.colours)) return false;
    }
    session.refine({ smooth: true });
    if (!person) {
      const coverage = session.coverage();
      if (coverage < 0.01 || coverage >= 0.99) return false;
    }
    const rows = Math.max(1, Math.floor((4 * 1024 * 1024) / (width * 4)));
    for (let y = 0; y < height; y += rows) {
      const cutout = session.compose(y, Math.min(rows, height - y));
      for (let i = 0; i < cutout.length; i += 4) {
        const alpha = cutout[i + 3] / 255;
        for (let c = 0; c < 3; c++) cutout[i + c] = Math.round(target[c] + alpha * (cutout[i + c] - target[c]));
        cutout[i + 3] = 255;
      }
      pixels.data.set(cutout, y * width * 4);
    }
    signal.throwIfAborted();
    draw.putImageData(pixels, 0, 0);
    return true;
  } finally {
    session.close();
  }
}
