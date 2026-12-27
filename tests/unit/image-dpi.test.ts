import { describe, it, expect } from "vitest";
import { crc32 } from "node:zlib";
import { readDpi, writeDpi } from "../../apps/web/src/lib/image-dpi";

const jfif = (unit: number, x: number, y: number) => [0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, unit, x >> 8, x & 255, y >> 8, y & 255, 0, 0];
const rest = [0xff, 0xdb, 0, 4, 1, 2, 0xff, 0xda, 0, 2, 9, 9, 0xff, 0xd9];
const jpeg = (...parts: number[][]) => Uint8Array.from([0xff, 0xd8, ...parts.flat(), ...rest]);
/** Exif with orientation 6 and 72 dpi, big-endian. */
const exif = () => {
  const tiff = [0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 4,
    1, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 1, 0x1a, 0, 5, 0, 0, 0, 1, 0, 0, 0, 62, 1, 0x1b, 0, 5, 0, 0, 0, 1, 0, 0, 0, 70, 1, 0x28, 0, 3, 0, 0, 0, 1, 0, 2, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 72, 0, 0, 0, 1, 0, 0, 0, 72, 0, 0, 0, 1];
  const body = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
  return [0xff, 0xe1, 0, body.length + 2, ...body];
};
const chunk = (type: string, data: number[]) => { const body = Buffer.concat([Buffer.from(type), Buffer.from(data)]), size = Buffer.alloc(4), crc = Buffer.alloc(4); size.writeUInt32BE(data.length); crc.writeUInt32BE(crc32(body)); return [...size, ...body, ...crc]; };
const png = (...extra: number[][]) => Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, ...chunk("IHDR", [0, 0, 0, 1, 0, 0, 0, 1, 8, 0, 0, 0, 0]), ...extra.flat(), ...chunk("IDAT", [1, 2, 3]), ...chunk("IEND", [])]);

describe("reading DPI", () => {
  it("reads JPG in dots per inch and per centimetre, Exif, and PNG", () => {
    expect(readDpi(jpeg(jfif(1, 300, 300)))).toEqual({ x: 300, y: 300 });
    expect(readDpi(jpeg(jfif(2, 118, 118)))).toEqual({ x: 300, y: 300 });
    expect(readDpi(jpeg(exif()))).toEqual({ x: 72, y: 72 });
    expect(readDpi(png(chunk("pHYs", [0, 0, 0x2e, 0x23, 0, 0, 0x2e, 0x23, 1])))).toEqual({ x: 300, y: 300 });
  });
  it("says nothing when the file doesn't say", () => {
    for (const file of [jpeg(), jpeg(jfif(0, 1, 1)), png(), png(chunk("pHYs", [0, 0, 0, 1, 0, 0, 0, 1, 0]))]) expect(readDpi(file)).toBeUndefined();
    expect(readDpi(Uint8Array.from([1, 2, 3]))).toBeUndefined();
    expect(readDpi(jpeg(exif()).slice(0, 40))).toBeUndefined();
  });
});

describe("changing DPI", () => {
  it("changes only the DPI: the picture data, turn and other details stay", () => {
    for (const file of [jpeg(), jpeg(jfif(1, 72, 72)), jpeg(jfif(1, 72, 72), exif()), jpeg(exif())]) {
      const out = writeDpi(file, 300);
      expect(readDpi(out)).toEqual({ x: 300, y: 300 });
      expect([...out.slice(-rest.length)]).toEqual(rest);
    }
    const both = writeDpi(jpeg(exif()), 300), text = Buffer.from(both).toString("latin1"), at = text.indexOf("Exif\0\0") + 6;
    expect([...both.slice(at + 10, at + 22)]).toEqual([1, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0]);
    expect([...both.slice(at + 62, at + 70)]).toEqual([0, 0, 1, 0x2c, 0, 0, 0, 1]);
  });
  it("writes a PNG with one valid pHYs before the picture data", () => {
    for (const file of [png(), png(chunk("pHYs", [0, 0, 0, 1, 0, 0, 0, 1, 1]))]) {
      const out = Buffer.from(writeDpi(file, 200)), at = out.indexOf("pHYs");
      expect(readDpi(out)).toEqual({ x: 200, y: 200 });
      expect(out.indexOf("pHYs", at + 1)).toBe(-1);
      expect(at).toBeLessThan(out.indexOf("IDAT"));
      expect(out.readUInt32BE(at + 13)).toBe(crc32(out.subarray(at, at + 13)));
    }
  });
  it("leaves the original alone and refuses what it can't do", () => {
    const file = jpeg(jfif(1, 72, 72)), copy = [...file];
    writeDpi(file, 300);
    expect([...file]).toEqual(copy);
    for (const dpi of [0, 2.5, 5000, NaN]) expect(() => writeDpi(file, dpi)).toThrow();
    expect(() => writeDpi(Uint8Array.from([1, 2, 3, 4]), 300)).toThrow(/JPG or PNG/);
  });
});
