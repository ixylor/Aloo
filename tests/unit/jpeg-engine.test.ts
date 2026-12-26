import { describe, it, expect, beforeAll } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { createJpegEngine } from "../../engines/image/js/jpeg";
import { ssim } from "../../apps/web/src/lib/ssim";

// MozJPEG (C) compiled to WASM: engines/image/build/image.wasm
// createJpegEngine(bytes) -> { encode(rgba, w, h, quality 1..100, opts?) -> Uint8Array JPEG,
//                              decode(jpeg) -> { data: Uint8ClampedArray RGBA, width, height },
//                              memoryBytes() }
const WASM = "engines/image/build/image.wasm";
let eng: Awaited<ReturnType<typeof createJpegEngine>>;

function photoLike(w: number, h: number) {
  const d = new Uint8ClampedArray(w * h * 4);
  let s = 7; const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    d[i] = 128 + 100 * Math.sin(x / 23) + rnd() * 12;
    d[i + 1] = 128 + 90 * Math.cos(y / 17) + rnd() * 12;
    d[i + 2] = 128 + 80 * Math.sin((x + y) / 31) + rnd() * 12;
    d[i + 3] = 255;
  }
  return d;
}

beforeAll(async () => {
  expect(existsSync(WASM), "run `pnpm build:wasm` first").toBe(true);
  eng = await createJpegEngine(readFileSync(WASM));
});

describe("jpeg engine (MozJPEG in C -> WASM)", () => {
  const W = 320, H = 240, px = photoLike(W, H);

  it("writes a valid baseline/progressive JPEG", () => {
    const j = eng.encode(px, W, H, 75);
    expect([j[0], j[1]]).toEqual([0xff, 0xd8]);
    expect([j[j.length - 2], j[j.length - 1]]).toEqual([0xff, 0xd9]);
  });

  it("smaller files at lower quality", () => {
    const sizes = [95, 75, 50, 25].map((q) => eng.encode(px, W, H, q).length);
    for (let i = 1; i < sizes.length; i++) expect(sizes[i]).toBeLessThan(sizes[i - 1]);
  });

  it("round-trips through decode with high similarity at q90", () => {
    const d = eng.decode(eng.encode(px, W, H, 90));
    expect([d.width, d.height]).toEqual([W, H]);
    expect(ssim({ data: px, width: W, height: H }, d)).toBeGreaterThan(0.95);
  });

  it("writes no metadata (no EXIF/APP1, no comment)", () => {
    const j = eng.encode(px, W, H, 80);
    for (let i = 2; i < j.length - 1; i++) {
      if (j[i] === 0xff && j[i + 1] === 0xe1) throw new Error("APP1 found");
      if (j[i] === 0xff && j[i + 1] === 0xfe) throw new Error("COM found");
      if (j[i] === 0xff && j[i + 1] === 0xda) break; // start of scan: headers done
    }
  });

  it("rejects bad input instead of crashing", () => {
    expect(() => eng.encode(new Uint8ClampedArray(10), 320, 240, 75)).toThrow();
    expect(() => eng.encode(px, 0, 240, 75)).toThrow();
    expect(() => eng.decode(new Uint8Array([0xff, 0xd8, 0x00]))).toThrow();
  });

  it("does not leak memory across many encodes", () => {
    for (let i = 0; i < 5; i++) eng.encode(px, W, H, 70);
    const before = eng.memoryBytes();
    for (let i = 0; i < 100; i++) eng.encode(px, W, H, 40 + (i % 50));
    expect(eng.memoryBytes()).toBe(before);
  });

  it("stays small enough to load on demand (< 300 KB gzipped)", async () => {
    const { gzipSync } = await import("node:zlib");
    expect(gzipSync(readFileSync(WASM)).length).toBeLessThan(300 * 1024);
  });
});
