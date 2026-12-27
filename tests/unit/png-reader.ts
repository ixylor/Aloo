import { expect } from "vitest";
import { inflateSync } from "node:zlib";
import { crc32 } from "../../apps/web/src/lib/png";

/** Reads an 8-bit PNG back: size, colour type and unfiltered pixels; checks every chunk's CRC. */
export function decodePng(png: Uint8Array) {
  expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  let at = 8;
  let width = 0, height = 0, type = -1;
  const data: Uint8Array[] = [];
  while (at < png.length) {
    const length = view.getUint32(at);
    const name = String.fromCharCode(...png.subarray(at + 4, at + 8));
    const body = png.subarray(at + 8, at + 8 + length);
    expect((crc32(png.subarray(at + 4, at + 8 + length)) ^ 0xffffffff) >>> 0, name).toBe(view.getUint32(at + 8 + length));
    if (name === "IHDR") {
      width = view.getUint32(at + 8);
      height = view.getUint32(at + 12);
      expect(body[8]).toBe(8);
      type = body[9];
    } else if (name === "IDAT") data.push(body);
    at += 12 + length;
  }
  const channels = { 0: 1, 4: 2, 2: 3, 6: 4 }[type as 0 | 2 | 4 | 6];
  const raw = inflateSync(Buffer.concat(data));
  const stride = width * channels;
  const pixels = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    for (let x = 0; x < stride; x++) {
      const value = raw[y * (stride + 1) + 1 + x];
      const left = x >= channels ? pixels[y * stride + x - channels] : 0;
      const up = y ? pixels[(y - 1) * stride + x] : 0;
      expect(filter).toBeLessThan(3);
      pixels[y * stride + x] = (value + (filter === 1 ? left : filter === 2 ? up : 0)) & 255;
    }
  }
  return { width, height, type, channels, pixels };
}
