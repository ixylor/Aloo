import { describe, it, expect, beforeAll } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { createBinaryEngine, photoDetail } from "../../engines/binary/js/binary";
import { describePhotoDetails, photoDetailsSummary } from "../../apps/web/src/lib/photo-details";

const WASM = "engines/binary/build/binary.wasm";
let eng: Awaited<ReturnType<typeof createBinaryEngine>>;

beforeAll(async () => {
  expect(existsSync(WASM), "run `pnpm build:wasm` first").toBe(true);
  eng = await createBinaryEngine(readFileSync(WASM));
});

const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
const be16 = (v: number) => [v >> 8, v & 255];
const be32 = (v: number) => [...be16(v >>> 16), ...be16(v & 0xffff)];

/** A JPEG whose Exif block holds a camera model and a GPS block, then a tiny scan. */
function jpeg() {
  const tiff = [
    ...ascii("MM"), 0, 42, ...be32(8),
    ...be16(2),
    ...be16(0x0110), ...be16(2), ...be32(4), ...ascii("Cam\0"),
    ...be16(0x8825), ...be16(4), ...be32(1), ...be32(38),
    ...be32(0),
    ...be16(1), ...be16(1), ...be16(2), ...be32(2), ...ascii("N\0\0\0"), ...be32(0),
  ];
  const exif = [...ascii("Exif\0\0"), ...tiff];
  return new Uint8Array([
    0xff, 0xd8, 0xff, 0xe1, ...be16(exif.length + 2), ...exif,
    0xff, 0xfe, 0, 6, ...ascii("note"),
    0xff, 0xda, 0, 2, 1, 2, 3, 0xff, 0xd9,
  ]);
}

describe("binary engine: photo details", () => {
  it("finds and removes Exif, GPS and comments without touching the image data", () => {
    const input = jpeg();
    const found = eng.photoDetails(input);
    expect(found?.bytes).toBeUndefined();
    expect(found?.details).toBe(photoDetail.exif | photoDetail.model | photoDetail.gps | photoDetail.text);
    const cleaned = eng.photoDetails(input, true)!;
    expect([...cleaned.bytes!]).toEqual([0xff, 0xd8, 0xff, 0xda, 0, 2, 1, 2, 3, 0xff, 0xd9]);
    expect([...input.subarray(0, 2)]).toEqual([0xff, 0xd8]);
  });

  it("returns null for files it cannot read", () => {
    expect(eng.photoDetails(new Uint8Array(4))).toBeNull();
    expect(eng.photoDetails(jpeg().subarray(0, 20), true)).toBeNull();
    expect(eng.photoDetails(new TextEncoder().encode("GIF89a, not a photo"), true)).toBeNull();
  });

  it("does not grow WASM memory on repeated calls", () => {
    const input = new Uint8Array(2 * 1024 * 1024);
    input.set(jpeg());
    eng.photoDetails(input, true);
    const before = eng.memoryBytes();
    for (let i = 0; i < 20; i++) eng.photoDetails(input, true);
    expect(eng.memoryBytes()).toBe(before);
  });
});

describe("photo details in plain words", () => {
  it("names what was found, location first", () => {
    expect(describePhotoDetails(photoDetail.exif | photoDetail.gps | photoDetail.date))
      .toEqual(["Location (GPS)", "Date taken", "Camera settings"]);
    expect(describePhotoDetails(photoDetail.model)).toEqual(["Camera model"]);
    const all = Object.values(photoDetail).reduce((a, b) => a | b, 0);
    expect(describePhotoDetails(all)).toHaveLength(Object.keys(photoDetail).length);
    expect(photoDetailsSummary(0)).toBe("No hidden details found");
  });
});
