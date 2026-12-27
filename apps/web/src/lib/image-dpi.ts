import { pngChunk } from "./png";

interface Dpi { x: number; y: number }

const jpgSignature = "\xff\xd8";
const pngSignature = "\x89PNG\r\n\x1a\n";
const dpiError = "Enter a whole number from 1 to 2400.";
const formatError = "Choose a JPG or PNG image.";

function matches(bytes: Uint8Array, offset: number, end: number, signature: string) {
  return signature.length <= end - offset &&
    [...signature].every((char, index) => bytes[offset + index] === char.charCodeAt(0));
}

function jpegDensity(bytes: Uint8Array, view: DataView, dpi?: number) {
  let jfif: Dpi | undefined;
  let exif: Dpi | undefined;
  let hasJfif = false;
  for (let offset = 2; offset < bytes.length;) {
    if (bytes[offset++] !== 0xff) break;
    while (offset < bytes.length && bytes[offset] === 0xff) offset++;
    if (offset >= bytes.length) break;
    const marker = bytes[offset++];
    if (marker === 0xd9) return { density: jfif ?? exif, hasJfif };
    if (marker === 0x01) continue;
    if (!marker || marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) ||
        bytes.length - offset < 2) break;
    const length = view.getUint16(offset);
    if (length < 2 || length > bytes.length - offset) break;
    if (marker === 0xda) return { density: jfif ?? exif, hasJfif };

    const body = offset + 2;
    const end = offset + length;
    if (marker === 0xe0 && end - body >= 14 && matches(bytes, body, end, "JFIF\0")) {
      hasJfif = true;
      const x = view.getUint16(body + 8);
      const y = view.getUint16(body + 10);
      const unit = bytes[body + 7];
      if (unit === 1 || unit === 2) jfif ??= inInches(x, y, unit === 1 ? 1 : 2.54);
      if (dpi !== undefined) {
        bytes[body + 7] = 1;
        view.setUint16(body + 8, dpi);
        view.setUint16(body + 10, dpi);
      }
    } else if (marker === 0xe1 && matches(bytes, body, end, "Exif\0\0")) {
      const density = exifDensity(bytes.subarray(body + 6, end), dpi);
      exif ??= density;
    }
    offset = end;
  }
  throw new Error("This JPG is incomplete or damaged.");
}

function inInches(x: number, y: number, factor: number): Dpi | undefined {
  return x > 0 && y > 0 ? { x: Math.round(x * factor), y: Math.round(y * factor) } : undefined;
}

function exifDensity(tiff: Uint8Array, dpi?: number) {
  if (tiff.length < 8) return;
  const little = tiff[0] === 0x49 && tiff[1] === 0x49;
  if (!little && !(tiff[0] === 0x4d && tiff[1] === 0x4d)) return;
  const view = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength);
  if (view.getUint16(2, little) !== 42) return;
  const directory = view.getUint32(4, little);
  if (directory < 8 || directory > tiff.length - 2) return;
  const count = view.getUint16(directory, little);
  const end = directory + 2 + count * 12 + 4;
  if (end > tiff.length) return;

  const resolutions: { tag: number; offset: number }[] = [];
  const units: number[] = [];
  for (let entry = directory + 2; entry < end - 4; entry += 12) {
    const tag = view.getUint16(entry, little);
    const type = view.getUint16(entry + 2, little);
    if (view.getUint32(entry + 4, little) !== 1) continue;
    if (tag === 0x128 && type === 3) units.push(entry + 8);
    if ((tag === 0x11a || tag === 0x11b) && type === 5) {
      const offset = view.getUint32(entry + 8, little);
      if (offset >= 8 && offset <= tiff.length - 8 && (offset + 8 <= directory || offset >= end)) {
        resolutions.push({ tag, offset });
      }
    }
  }
  const unit = units.length ? view.getUint16(units[0], little) : 2;
  let x = 0;
  let y = 0;
  for (const { tag, offset } of resolutions) {
    const denominator = view.getUint32(offset + 4, little);
    const value = denominator ? view.getUint32(offset, little) / denominator : 0;
    if (tag === 0x11a) x = value;
    else y = value;
  }
  if (dpi !== undefined && resolutions.length) {
    for (const { offset } of resolutions) {
      view.setUint32(offset, dpi, little);
      view.setUint32(offset + 4, 1, little);
    }
    for (const offset of units) view.setUint16(offset, 2, little);
  }
  if (unit === 2 || unit === 3) return inInches(x, y, unit === 2 ? 1 : 2.54);
}

function* pngChunks(bytes: Uint8Array, view: DataView) {
  for (let start = 8; start <= bytes.length - 12;) {
    const length = view.getUint32(start);
    if (length > bytes.length - start - 12) break;
    const end = start + length + 12;
    const type = view.getUint32(start + 4);
    if (start === 8 && (length !== 13 || type !== 0x49484452)) break; // IHDR
    yield { start, end, length, type };
    if (type === 0x49454e44 && length === 0) return; // IEND
    start = end;
  }
  throw new Error("This PNG is incomplete or damaged.");
}

const phys = 0x70485973; // pHYs

export function readDpi(bytes: Uint8Array): Dpi | undefined {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  try {
    if (matches(bytes, 0, bytes.length, jpgSignature)) return jpegDensity(bytes, view).density;
    if (matches(bytes, 0, bytes.length, pngSignature)) {
      let density: Dpi | undefined;
      for (const { start, length, type } of pngChunks(bytes, view)) {
        if (type === phys && length === 9 && bytes[start + 16] === 1) {
          density ??= inInches(view.getUint32(start + 8), view.getUint32(start + 12), 0.0254);
        }
      }
      return density;
    }
  } catch {
    return undefined;
  }
}

export function writeDpi(bytes: Uint8Array, dpi: number) {
  if (!Number.isInteger(dpi) || dpi < 1 || dpi > 2400) throw new RangeError(dpiError);
  if (matches(bytes, 0, bytes.length, jpgSignature)) {
    const copy = new Uint8Array(bytes);
    const { hasJfif } = jpegDensity(copy, new DataView(copy.buffer), dpi);
    if (hasJfif) return copy;
    const out = new Uint8Array(copy.length + 18);
    out.set([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1,
      1, dpi >>> 8, dpi & 255, dpi >>> 8, dpi & 255, 0, 0]);
    out.set(copy.subarray(2), 20);
    return out;
  }
  if (!matches(bytes, 0, bytes.length, pngSignature)) throw new Error(formatError);

  const pixelsPerMetre = Math.round(dpi / 0.0254);
  const data = new Uint8Array(9);
  const density = new DataView(data.buffer);
  density.setUint32(0, pixelsPerMetre);
  density.setUint32(4, pixelsPerMetre);
  data[8] = 1;
  const chunk = pngChunk("pHYs", data);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const headerEnd = 33; // Signature and IHDR
  let size = bytes.length + chunk.length;
  for (const { start, end, type } of pngChunks(bytes, view)) {
    if (type === phys) size -= end - start;
  }
  const out = new Uint8Array(size);
  out.set(bytes.subarray(0, headerEnd));
  out.set(chunk, headerEnd);
  let source = headerEnd;
  let target = headerEnd + chunk.length;
  for (const { start, end, type } of pngChunks(bytes, view)) {
    if (type !== phys) continue;
    out.set(bytes.subarray(source, start), target);
    target += start - source;
    source = end;
  }
  out.set(bytes.subarray(source), target);
  return out;
}
