/** Pure helpers for finding a person with MODNet: sizes, the input tensor, the matte,
 * and checking downloaded files. No browser-only APIs except crypto.subtle. */

/** MODNet works on the photo with its long side at this many pixels. */
export const matteLongSide = 512;
/** MODNet needs both sides to be multiples of this. */
export const matteStride = 32;

export interface MatteSize {
  /** The photo, scaled (never up) so its long side is at most `matteLongSide`. */
  width: number;
  height: number;
  /** The tensor size: width and height rounded up to multiples of `matteStride`. */
  paddedWidth: number;
  paddedHeight: number;
}

export function matteSize(width: number, height: number, longSide = matteLongSide, stride = matteStride): MatteSize {
  if (!(width >= 1 && height >= 1)) throw new RangeError("The photo has no pixels.");
  const scale = Math.min(1, longSide / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  const up = (value: number) => Math.max(stride, Math.ceil(value / stride) * stride);
  return { width: w, height: h, paddedWidth: up(w), paddedHeight: up(h) };
}

/** RGBA pixels (width × height) → a 1 × 3 × paddedHeight × paddedWidth tensor, channels
 * first, scaled to -1…1 as the model card says (rescale 1/255, then mean 0.5 and std 0.5).
 * The padding repeats the nearest edge pixel so the model sees no hard border. */
export function inputTensor(rgba: ArrayLike<number>, { width, height, paddedWidth, paddedHeight }: MatteSize) {
  if (rgba.length !== width * height * 4) throw new RangeError("The pixels do not match the size.");
  const plane = paddedWidth * paddedHeight;
  const out = new Float32Array(plane * 3);
  for (let y = 0; y < paddedHeight; y++) {
    const row = Math.min(y, height - 1) * width;
    for (let x = 0; x < paddedWidth; x++) {
      const source = (row + Math.min(x, width - 1)) * 4;
      const target = y * paddedWidth + x;
      out[target] = rgba[source] / 127.5 - 1;
      out[plane + target] = rgba[source + 1] / 127.5 - 1;
      out[2 * plane + target] = rgba[source + 2] / 127.5 - 1;
    }
  }
  return out;
}

/** The model's matte (0…1, paddedWidth wide) → an 8-bit mask of the unpadded size. */
export function matteToMask(matte: ArrayLike<number>, { width, height, paddedWidth, paddedHeight }: MatteSize) {
  if (matte.length !== paddedWidth * paddedHeight) throw new RangeError("The matte does not match the size.");
  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const value = matte[y * paddedWidth + x];
      out[y * width + x] = value > 0 ? (value < 1 ? Math.round(value * 255) : 255) : 0;
    }
  }
  return out;
}

/** Puts downloaded parts back together, checking the total length. */
export function joinParts(parts: ArrayLike<number>[] | Uint8Array[], total: number) {
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    if (offset + part.length > total) throw new RangeError("The downloaded parts are larger than expected.");
    out.set(part, offset);
    offset += part.length;
  }
  if (offset !== total) throw new RangeError("Some downloaded parts are missing.");
  return out;
}

export async function sha256Hex(bytes: Uint8Array | ArrayBuffer) {
  const digest = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** True when bytes start like a gzip stream. */
export function isGzip(bytes: Uint8Array) {
  return bytes.length > 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}

/** "about 17 MB" style size for the download note (decimal megabytes, rounded up). */
export function megabytes(bytes: number) {
  return `${Math.max(1, Math.ceil(bytes / 1_000_000))} MB`;
}
