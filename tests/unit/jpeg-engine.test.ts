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

// A ~300-byte file that declares a 16384 x 16384 progressive colour image.
function hostileJpeg() {
  const out: number[] = [];
  const word = (w: number) => out.push(w >> 8, w & 0xff);
  word(0xffd8);
  word(0xffdb); word(67); out.push(0, ...new Array(64).fill(1));
  word(0xffc2); word(17); out.push(8); word(16384); word(16384);
  out.push(3, 1, 0x11, 0, 2, 0x11, 0, 3, 0x11, 0);
  word(0xffc4); word(20); out.push(0x00, 1, ...new Array(15).fill(0), 0);
  word(0xffda); word(12); out.push(3, 1, 0, 2, 0, 3, 0, 0, 0, 0);
  out.push(0, 0, 0, 0);
  word(0xffd9);
  return Uint8Array.from(out);
}

// A module with the engine's exports whose codec calls trap.
function trappingModule() {
  const section = (id: number, body: number[]) => [id, body.length, ...body];
  const name = (text: string) => [text.length, ...Array.from(text, (c) => c.charCodeAt(0))];
  const i32 = 0x7f;
  const types = [5,
    0x60, 0, 0,
    0x60, 1, i32, 1, i32,
    0x60, 1, i32, 0,
    0x60, 7, ...new Array(7).fill(i32), 1, i32,
    0x60, 5, ...new Array(5).fill(i32), 1, i32];
  const exports = [6,
    ...name("memory"), 2, 0,
    ...name("_initialize"), 0, 0,
    ...name("alloo_alloc"), 0, 1,
    ...name("alloo_free"), 0, 2,
    ...name("alloo_jpeg_encode"), 0, 3,
    ...name("alloo_jpeg_decode"), 0, 4];
  const empty = [2, 0, 0x0b];
  const trap = [3, 0, 0x00, 0x0b];
  // alloo_alloc grows memory by one page and returns the new page's address.
  const grow = [9, 0, 0x41, 1, 0x40, 0, 0x41, 16, 0x74, 0x0b];
  return Uint8Array.from([
    0x00, 0x61, 0x73, 0x6d, 1, 0, 0, 0,
    ...section(1, types),
    ...section(3, [5, 0, 1, 2, 3, 4]),
    ...section(5, [1, 0, 1]),
    ...section(7, exports),
    ...section(10, [5, ...empty, ...grow, ...empty, ...trap, ...trap]),
  ]);
}

describe("jpeg engine: damaged and hostile files", () => {
  const W = 160, H = 120, px = photoLike(W, H);

  it("rejects a tiny file declaring a huge image without growing memory", () => {
    const jpeg = hostileJpeg();
    expect(jpeg.length).toBeLessThan(400);
    const before = eng.memoryBytes();
    expect(() => eng.decode(jpeg)).toThrow();
    expect(eng.memoryBytes() - before).toBeLessThan(300 * 1024 * 1024);
  });

  it("still decodes after rejecting a hostile file", () => {
    expect(() => eng.decode(hostileJpeg())).toThrow();
    const d = eng.decode(eng.encode(px, W, H, 90));
    expect([d.width, d.height]).toEqual([W, H]);
  });

  it("decodes a file with stray bytes before a marker", () => {
    const j = eng.encode(px, W, H, 90);
    let at = 2;
    while (!(j[at] === 0xff && j[at + 1] === 0xdb)) at++;
    const damaged = new Uint8Array(j.length + 3);
    damaged.set(j.subarray(0, at));
    damaged.set([0x00, 0x12, 0x34], at);
    damaged.set(j.subarray(at), at + 3);
    const d = eng.decode(damaged);
    expect([d.width, d.height]).toEqual([W, H]);
    expect(ssim({ data: px, width: W, height: H }, d)).toBeGreaterThan(0.95);
  });

  it("decodes a file missing its end marker", () => {
    for (const progressive of [false, true]) {
      const j = eng.encode(px, W, H, 90, { progressive });
      const d = eng.decode(j.subarray(0, j.length - 2));
      expect([d.width, d.height]).toEqual([W, H]);
      expect(ssim({ data: px, width: W, height: H }, d)).toBeGreaterThan(0.95);
    }
  });

  it("starts a fresh instance after the engine traps", async () => {
    const fake = await createJpegEngine(trappingModule());
    const start = fake.memoryBytes();
    expect(() => fake.decode(new Uint8Array(8))).toThrow();
    expect(fake.memoryBytes()).toBe(start);
    expect(() => fake.encode(new Uint8ClampedArray(4), 1, 1, 75)).toThrow();
    expect(fake.memoryBytes()).toBe(start);
  });
});
