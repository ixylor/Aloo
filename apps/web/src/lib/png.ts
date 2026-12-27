/**
 * A small PNG writer for 8-bit pixels: gray, gray + alpha, RGB or RGBA (1 to 4 channels), with
 * straight (not premultiplied) alpha, so colours under transparent parts are kept exactly.
 * Compression uses the browser's own deflate (CompressionStream).
 */

const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes: Uint8Array, crc = 0xffffffff) {
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8);
  return crc;
}

const colourTypes = { 1: 0, 2: 4, 3: 2, 4: 6 } as const;

export function pngChunk(type: string, data: Uint8Array) {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, (crc32(out.subarray(4, 8 + data.length)) ^ 0xffffffff) >>> 0);
  return out;
}

/**
 * Filters each row with whichever of None, Sub or Up gives the smallest sum (a usual PNG
 * heuristic), ready for deflate.
 */
export function filterRows(pixels: Uint8Array, width: number, height: number, channels: number) {
  const stride = width * channels;
  const out = new Uint8Array((stride + 1) * height);
  const trial = [new Uint8Array(stride), new Uint8Array(stride), new Uint8Array(stride)];
  for (let y = 0; y < height; y++) {
    const row = pixels.subarray(y * stride, (y + 1) * stride);
    const above = y ? pixels.subarray((y - 1) * stride, y * stride) : undefined;
    let best = 0;
    let bestSum = Infinity;
    for (let type = 0; type < 3; type++) {
      const target = trial[type];
      let sum = 0;
      for (let x = 0; x < stride; x++) {
        const left = x >= channels ? row[x - channels] : 0;
        const up = above ? above[x] : 0;
        const value = (row[x] - (type === 1 ? left : type === 2 ? up : 0)) & 255;
        target[x] = value;
        sum += value < 128 ? value : 256 - value;
      }
      if (sum < bestSum) {
        bestSum = sum;
        best = type;
      }
    }
    out[y * (stride + 1)] = best;
    out.set(trial[best], y * (stride + 1) + 1);
  }
  return out;
}

async function deflate(data: Uint8Array) {
  const stream = new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new CompressionStream("deflate"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** A PNG file of `width` × `height` pixels of `channels` bytes each, rows top to bottom. */
export async function encodePng(pixels: Uint8Array, width: number, height: number, channels: 1 | 2 | 3 | 4) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) throw new Error("The picture has no size.");
  if (pixels.length < width * height * channels) throw new Error("The picture's data is incomplete.");
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header[8] = 8;
  header[9] = colourTypes[channels];
  const data = await deflate(filterRows(pixels, width, height, channels));
  return new Blob([
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", header), pngChunk("IDAT", data), pngChunk("IEND", new Uint8Array(0)),
  ] as Uint8Array<ArrayBuffer>[], { type: "image/png" });
}

/**
 * Joins colour pixels (1 or 3 channels) with an 8-bit mask into gray + alpha or RGBA. A mask of
 * another size is stretched to fit (nearest pixel).
 */
export function withAlpha(pixels: Uint8Array, width: number, height: number, components: 1 | 3,
  mask: Uint8Array, maskWidth: number, maskHeight: number) {
  const channels = components + 1;
  const out = new Uint8Array(width * height * channels);
  for (let y = 0; y < height; y++) {
    const my = Math.min(maskHeight - 1, Math.floor((y * maskHeight) / height));
    for (let x = 0; x < width; x++) {
      const mx = Math.min(maskWidth - 1, Math.floor((x * maskWidth) / width));
      const from = (y * width + x) * components;
      const to = (y * width + x) * channels;
      for (let c = 0; c < components; c++) out[to + c] = pixels[from + c];
      out[to + components] = mask[my * maskWidth + mx];
    }
  }
  return out;
}
