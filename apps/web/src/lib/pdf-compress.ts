/**
 * Making a PDF smaller: pictures are saved again as JPEGs at one quality for the whole document
 * (and, when that is not enough, at a lower resolution), everything else is only packed more
 * tightly. With a target size the quality and resolution are searched so the file lands just
 * under it. The engine calls are passed in, so this file holds no engine code.
 */

/** The parts of the PDF engine used here (engines/pdfedit/js/pdfedit.ts). */
export interface PdfPictureInfo {
  index: number;
  kind: "jpeg" | "pixels";
  width: number;
  height: number;
  components: 1 | 3;
  storedBytes: number;
  pageWidth: number;
  pageHeight: number;
}

export interface CompressEngine {
  compressOpen(data: Uint8Array): PdfPictureInfo[];
  pictureData(index: number): Uint8Array;
  replacePicture(index: number, jpeg: Uint8Array, width: number, height: number): void;
  compressReset(): void;
  compressWrite(): { bytes: Uint8Array; pages: number };
  compressClose(): void;
}

/** The JPEG engine (engines/image/js/jpeg.ts). */
export interface JpegCodec {
  encode(rgba: Uint8Array | Uint8ClampedArray, width: number, height: number, quality: number): Uint8Array;
  decode(jpeg: Uint8Array): { data: Uint8ClampedArray; width: number; height: number };
}

export type PdfPreset = "smallest" | "balanced" | "best";

/** Quality and largest resolution (dots per inch across the page) of each preset. */
export const presets: Record<PdfPreset, { quality: number; dpi: number }> = {
  best: { quality: 85, dpi: 300 },
  balanced: { quality: 70, dpi: 150 },
  smallest: { quality: 45, dpi: 100 },
};

/** Resolutions tried in turn for a target size; 0 keeps every picture's own resolution. */
export const dpiSteps = [0, 300, 200, 150, 120, 100, 90];
/** Below this, scanned pages become hard to read. */
export const lowestDpi = 90;
/** Highest quality used for a target, and the lowest before the resolution goes down. */
export const topQuality = 85;
export const usualLowestQuality = 40;
/** Only at the lowest resolution does the quality go this low. */
export const lowestQuality = 10;
/** Qualities tried on each picture; sizes in between are estimated. */
export const qualityLadder = [85, 65, 45, 30, 20, 10];

export interface CompressPdfOptions {
  /** Aim for a file of at most this many bytes. Without it, `preset` is used. */
  targetBytes?: number;
  preset?: PdfPreset;
  signal?: AbortSignal;
  progress?: (fraction: number) => void;
}

export interface CompressPdfResult {
  bytes: Uint8Array;
  pages: number;
  /** The original file was smaller than anything made, so it is given back unchanged. */
  keptOriginal: boolean;
  /** At or under the target (always true without one). */
  hitTarget: boolean;
  /** The original was already under the target. */
  alreadyUnder: boolean;
  pictures: number;
  /** Pictures saved again. */
  changed: number;
  quality: number | null;
  /** Largest resolution used, when pictures were made smaller in size; null when kept. */
  dpi: number | null;
}

/** Dots per inch of a picture stretched over the longest side of its page. */
export function pictureDpi(picture: Pick<PdfPictureInfo, "width" | "height" | "pageWidth" | "pageHeight">) {
  const pageInches = Math.max(1, picture.pageWidth, picture.pageHeight) / 72;
  return Math.max(picture.width, picture.height) / pageInches;
}

/** The picture's size in pixels with at most `dpi` dots per inch (0: unchanged). */
export function scaledSize(picture: Pick<PdfPictureInfo, "width" | "height" | "pageWidth" | "pageHeight">, dpi: number) {
  const current = pictureDpi(picture);
  if (!dpi || current <= dpi) return { width: picture.width, height: picture.height };
  const scale = dpi / current;
  return {
    width: Math.max(1, Math.round(picture.width * scale)),
    height: Math.max(1, Math.round(picture.height * scale)),
  };
}

/** Estimated bytes at `quality` from [quality, bytes] samples, interpolated on a log scale. */
export function estimateBytes(samples: readonly (readonly [number, number])[], quality: number) {
  if (!samples.length) return Infinity;
  const sorted = [...samples].sort((a, b) => a[0] - b[0]);
  if (quality <= sorted[0][0]) return sorted[0][1];
  const last = sorted[sorted.length - 1];
  if (quality >= last[0]) return last[1];
  for (let i = 1; i < sorted.length; i++) {
    const [q1, s1] = sorted[i];
    if (quality > q1) continue;
    const [q0, s0] = sorted[i - 1];
    const t = (quality - q0) / (q1 - q0);
    return Math.exp(Math.log(Math.max(1, s0)) * (1 - t) + Math.log(Math.max(1, s1)) * t);
  }
  return last[1];
}

/** What one picture adds to the file: its new size, or what it has now when that is smaller. */
export interface PictureSizes { samples: readonly (readonly [number, number])[]; keepBytes: number; lossless?: boolean }

/**
 * The highest quality from `lowest` to `highest` whose estimated file size fits in `budget`
 * bytes, given `fixed` bytes for everything but the pictures. Null when none fits.
 */
export function chooseQuality(pictures: readonly PictureSizes[], fixed: number, budget: number, lowest: number, highest: number) {
  const total = (quality: number) => pictures.reduce((sum, picture) =>
    sum + (picture.lossless ? picture.keepBytes : Math.min(picture.keepBytes, estimateBytes(picture.samples, quality))), fixed);
  for (let quality = highest; quality >= lowest; quality--) {
    if (total(quality) <= budget) return quality;
  }
  return null;
}

/**
 * Averages `channels`-byte pixels (1 gray, 3 RGB, 4 RGBA) down to width × height RGBA pixels
 * (or just widens them to RGBA at the same size). Reads one source row at a time.
 */
export function shrinkToRgba(source: Uint8Array | Uint8ClampedArray, sourceWidth: number, sourceHeight: number,
  channels: 1 | 3 | 4, width: number, height: number) {
  if (width < 1 || height < 1 || width > sourceWidth || height > sourceHeight ||
      source.length < sourceWidth * sourceHeight * channels) {
    throw new RangeError("The picture cannot be resized to that size.");
  }
  const output = new Uint8ClampedArray(width * height * 4);
  const sums = new Float64Array(width * 3);
  const counts = new Float64Array(width);
  const columns = new Int32Array(sourceWidth);
  for (let x = 0; x < sourceWidth; x++) columns[x] = Math.min(width - 1, Math.floor(x * width / sourceWidth));
  let row = 0;
  const flush = () => {
    for (let x = 0; x < width; x++) {
      const n = counts[x] || 1;
      const at = (row * width + x) * 4;
      output[at] = sums[x * 3] / n + 0.5;
      output[at + 1] = sums[x * 3 + 1] / n + 0.5;
      output[at + 2] = sums[x * 3 + 2] / n + 0.5;
      output[at + 3] = 255;
    }
    sums.fill(0);
    counts.fill(0);
  };
  for (let y = 0; y < sourceHeight; y++) {
    const target = Math.min(height - 1, Math.floor(y * height / sourceHeight));
    if (target !== row) {
      flush();
      row = target;
    }
    let at = y * sourceWidth * channels;
    for (let x = 0; x < sourceWidth; x++, at += channels) {
      const column = columns[x];
      const r = source[at];
      sums[column * 3] += r;
      sums[column * 3 + 1] += channels === 1 ? r : source[at + 1];
      sums[column * 3 + 2] += channels === 1 ? r : source[at + 2];
      counts[column]++;
    }
  }
  flush();
  return output;
}

/** True when a picture has many colours, like a photo; drawings and screenshots of text have few. */
export function looksLikePhoto(pixels: Uint8Array | Uint8ClampedArray, channels: 1 | 3 | 4, count: number) {
  const step = Math.max(1, Math.floor(count / 65536));
  const seen = new Set<number>();
  for (let i = 0; i < count; i += step) {
    const at = i * channels;
    const colour = channels === 1 ? pixels[at] : (pixels[at] << 16) | (pixels[at + 1] << 8) | pixels[at + 2];
    seen.add(colour);
    if (seen.size >= 1024) return true;
  }
  return channels === 1 ? seen.size >= 160 : false;
}

/** The number of colour components in a JPEG's frame header, or 0 if it cannot be found. */
export function jpegComponents(jpeg: Uint8Array) {
  if (jpeg[0] !== 0xff || jpeg[1] !== 0xd8) return 0;
  let at = 2;
  while (at + 9 < jpeg.length) {
    if (jpeg[at] !== 0xff) return 0;
    const marker = jpeg[at + 1];
    if (marker === 0xff) { at++; continue; }
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) { at += 2; continue; }
    const length = (jpeg[at + 2] << 8) | jpeg[at + 3];
    if ((marker >= 0xc0 && marker <= 0xcf) && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return jpeg[at + 9];
    if (marker === 0xda || length < 2) return 0;
    at += 2 + length;
  }
  return 0;
}

const pause = () => new Promise<void>((resolve) => setTimeout(resolve));

/** Makes a PDF smaller. See CompressPdfOptions. */
export async function compressPdf(engine: CompressEngine, jpeg: JpegCodec, original: Uint8Array,
  { targetBytes, preset = "balanced", signal, progress = () => {} }: CompressPdfOptions = {}): Promise<CompressPdfResult> {
  if (targetBytes !== undefined && (!Number.isFinite(targetBytes) || targetBytes < 1)) {
    throw new RangeError("Enter a target size, such as 200 KB.");
  }
  const pictures = engine.compressOpen(original);
  try {
    return await squeeze(engine, jpeg, original, pictures, { targetBytes, preset, signal, progress });
  } finally {
    engine.compressClose();
  }
}

async function squeeze(engine: CompressEngine, jpeg: JpegCodec, original: Uint8Array, pictures: PdfPictureInfo[],
  { targetBytes, preset, signal, progress }: Required<Pick<CompressPdfOptions, "preset" | "progress">> & CompressPdfOptions) {
  const target = targetBytes ?? Infinity;
  const repacked = engine.compressWrite();
  const pages = repacked.pages;
  const done = (bytes: Uint8Array, changed: number, quality: number | null, dpi: number | null): CompressPdfResult => {
    progress(1);
    const keptOriginal = bytes.length >= original.length;
    const chosen = keptOriginal ? original : bytes;
    return {
      bytes: chosen, pages, keptOriginal, hitTarget: chosen.length <= target, alreadyUnder: false,
      pictures: pictures.length, changed: keptOriginal ? 0 : changed, quality: keptOriginal ? null : quality,
      dpi: keptOriginal ? null : dpi,
    };
  };
  if (original.length <= target && targetBytes !== undefined) {
    progress(1);
    return { bytes: original, pages, keptOriginal: true, hitTarget: true, alreadyUnder: true,
      pictures: pictures.length, changed: 0, quality: null, dpi: null };
  }
  if (!pictures.length) return done(repacked.bytes, 0, null, null);

  /** Pixels of a picture as RGBA at the given size, or null when it should stay as it is. */
  const photos = new Map<number, boolean>();
  function pixelsOf(picture: PdfPictureInfo, width: number, height: number) {
    const data = engine.pictureData(picture.index);
    if (picture.kind === "pixels") {
      let photo = photos.get(picture.index);
      if (photo === undefined) {
        photo = looksLikePhoto(data, picture.components, picture.width * picture.height);
        photos.set(picture.index, photo);
      }
      return photo ? shrinkToRgba(data, picture.width, picture.height, picture.components, width, height) : null;
    }
    const components = jpegComponents(data);
    if (components !== 1 && components !== 3) return null;
    let decoded: ReturnType<JpegCodec["decode"]>;
    try {
      decoded = jpeg.decode(data);
    } catch {
      return null;
    }
    if (decoded.width !== picture.width || decoded.height !== picture.height) return null;
    return shrinkToRgba(decoded.data, decoded.width, decoded.height, 4, width, height);
  }

  /** Saves every picture again at `quality` and `dpi` and writes the file. */
  async function make(quality: number, dpi: number, from: number, to: number) {
    engine.compressReset();
    let changed = 0;
    for (const [at, picture] of pictures.entries()) {
      signal?.throwIfAborted();
      const { width, height } = scaledSize(picture, dpi);
      const rgba = pixelsOf(picture, width, height);
      if (rgba) {
        const saved = jpeg.encode(rgba, width, height, quality);
        if (saved.length < picture.storedBytes) {
          engine.replacePicture(picture.index, saved, width, height);
          changed++;
        }
      }
      progress(from + (to - from) * (at + 1) / pictures.length);
      await pause();
    }
    return { bytes: engine.compressWrite().bytes, changed };
  }

  if (targetBytes === undefined) {
    const { quality, dpi } = presets[preset];
    const made = await make(quality, dpi, 0, 0.95);
    const best = made.bytes.length <= repacked.bytes.length ? made : { bytes: repacked.bytes, changed: 0 };
    return done(best.bytes, best.changed, quality, dpi);
  }

  // Everything but the pictures: the file with every picture emptied.
  for (const picture of pictures) engine.replacePicture(picture.index, new Uint8Array(0), picture.width, picture.height);
  const fixed = engine.compressWrite().bytes.length;
  engine.compressReset();
  const budget = Math.floor(target * 0.98);

  // Sizes at each quality on the ladder, per picture and pixel size.
  const measured = new Map<string, PictureSizes>();
  async function measure(dpi: number, from: number, to: number) {
    const sizes: PictureSizes[] = [];
    for (const [at, picture] of pictures.entries()) {
      signal?.throwIfAborted();
      const { width, height } = scaledSize(picture, dpi);
      const key = `${picture.index}:${width}x${height}`;
      let entry = measured.get(key);
      if (!entry) {
        const rgba = pixelsOf(picture, width, height);
        entry = rgba
          ? { samples: qualityLadder.map((quality) => [quality, jpeg.encode(rgba, width, height, quality).length] as const), keepBytes: picture.storedBytes }
          : { samples: [], keepBytes: picture.storedBytes, lossless: true };
        measured.set(key, entry);
        await pause();
      }
      sizes.push(entry);
      progress(from + (to - from) * (at + 1) / pictures.length);
    }
    return sizes;
  }

  const lowestFor = (dpi: number) => dpi === lowestDpi ? lowestQuality : usualLowestQuality;
  let smallest: { bytes: Uint8Array; changed: number; quality: number; dpi: number } | undefined;
  const full = await measure(0, 0.02, 0.3);
  for (const [step, dpi] of dpiSteps.entries()) {
    // Skip resolutions that cannot be enough: pictures shrink about with their pixel count.
    if (dpi && dpi !== lowestDpi) {
      const guess = full.map((sizes, at) => {
        const picture = pictures[at];
        const { width, height } = scaledSize(picture, dpi);
        const share = (width * height) / (picture.width * picture.height);
        return { ...sizes, samples: sizes.samples.map(([quality, bytes]) => [quality, bytes * share] as const) };
      });
      if (chooseQuality(guess, fixed, budget, lowestFor(dpi), lowestFor(dpi)) === null) continue;
    }
    const sizes = dpi ? await measure(dpi, 0.3 + step * 0.05, 0.35 + step * 0.05) : full;
    let quality = chooseQuality(sizes, fixed, budget, lowestFor(dpi), topQuality);
    if (quality === null) {
      if (dpi !== lowestDpi) continue;
      quality = lowestQuality;
    }
    // The estimate can be a little off: try slightly lower qualities before a lower resolution.
    for (let attempt = 0; attempt < 4; attempt++) {
      const made = await make(quality, dpi, 0.7, 0.98);
      if (!smallest || made.bytes.length < smallest.bytes.length) smallest = { ...made, quality, dpi };
      if (made.bytes.length <= target) return done(made.bytes, made.changed, quality, dpi);
      const lower = Math.max(lowestFor(dpi), Math.floor(quality * Math.min(0.9, target / made.bytes.length)));
      if (lower >= quality) break;
      quality = lower;
    }
  }
  // The target cannot be reached: give the smallest file found.
  const last = smallest && smallest.bytes.length < repacked.bytes.length ? smallest : { bytes: repacked.bytes, changed: 0, quality: null, dpi: null };
  return done(last.bytes, last.changed, last.quality, last.dpi);
}
