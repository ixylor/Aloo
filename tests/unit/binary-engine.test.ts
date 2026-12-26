import { describe, it, expect, beforeAll } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { createBinaryEngine } from "../../engines/binary/js/binary";

const WASM = "engines/binary/build/binary.wasm";
const enc = (s: string) => new TextEncoder().encode(s);
const bytes = (...xs: (number | string)[]) => {
  const out: number[] = [];
  for (const x of xs) typeof x === "string" ? out.push(...enc(x)) : out.push(x);
  return new Uint8Array(out);
};
const pad = (u: Uint8Array, n = 64) => { const o = new Uint8Array(Math.max(n, u.length)); o.set(u); return o; };

let eng: Awaited<ReturnType<typeof createBinaryEngine>>;

beforeAll(async () => {
  expect(existsSync(WASM), "run `pnpm build:wasm` first").toBe(true);
  eng = await createBinaryEngine(readFileSync(WASM));
});

describe("binary engine (C -> WASM): crc32", () => {
  it("matches the standard check values", () => {
    expect(eng.crc32(enc(""))).toBe(0);
    expect(eng.crc32(enc("123456789"))).toBe(0xcbf43926);
    expect(eng.crc32(enc("The quick brown fox jumps over the lazy dog"))).toBe(0x414fa339);
  });

  it("returns an unsigned 32-bit number", () => {
    const v = eng.crc32(new Uint8Array([0xff, 0xff, 0xff, 0xff]));
    expect(v).toBeGreaterThanOrEqual(0);
    expect(v).toBe(0xffffffff);
  });

  it("handles inputs larger than one chunk (8 MiB) identically to a JS reference", () => {
    const big = new Uint8Array(8 * 1024 * 1024 + 123);
    for (let i = 0; i < big.length; i++) big[i] = (i * 31 + 7) & 0xff;
    let c = ~0 >>> 0;
    const table = new Uint32Array(256).map((_, n) => {
      let k = n; for (let j = 0; j < 8; j++) k = k & 1 ? 0xedb88320 ^ (k >>> 1) : k >>> 1; return k >>> 0;
    });
    for (let i = 0; i < big.length; i++) c = table[(c ^ big[i]) & 0xff] ^ (c >>> 8);
    expect(eng.crc32(big)).toBe((c ^ ~0) >>> 0);
  });
});

describe("binary engine: file type detection", () => {
  const cases: [string, Uint8Array, string, string][] = [
    ["png", bytes(0x89, "PNG", 0x0d, 0x0a, 0x1a, 0x0a), "png", "image/png"],
    ["jpeg", bytes(0xff, 0xd8, 0xff, 0xe0), "jpg", "image/jpeg"],
    ["gif", bytes("GIF89a"), "gif", "image/gif"],
    ["webp", bytes("RIFF", 0, 0, 0, 0, "WEBPVP8 "), "webp", "image/webp"],
    ["bmp", bytes("BM"), "bmp", "image/bmp"],
    ["ico", bytes(0, 0, 1, 0, 1, 0), "ico", "image/x-icon"],
    ["tiff-le", bytes("II", 42, 0), "tif", "image/tiff"],
    ["avif", bytes(0, 0, 0, 0x1c, "ftypavif"), "avif", "image/avif"],
    ["pdf", bytes("%PDF-1.7"), "pdf", "application/pdf"],
    ["zip", bytes("PK", 3, 4), "zip", "application/zip"],
    ["gzip", bytes(0x1f, 0x8b, 8), "gz", "application/gzip"],
    ["7z", bytes("7z", 0xbc, 0xaf, 0x27, 0x1c), "7z", "application/x-7z-compressed"],
    ["rar", bytes("Rar!", 0x1a, 0x07), "rar", "application/vnd.rar"],
    ["mp4", bytes(0, 0, 0, 0x18, "ftypisom"), "mp4", "video/mp4"],
    ["wav", bytes("RIFF", 0, 0, 0, 0, "WAVEfmt "), "wav", "audio/wav"],
    ["mp3", bytes("ID3", 3, 0), "mp3", "audio/mpeg"],
    ["exe", bytes("MZ"), "exe", "application/vnd.microsoft.portable-executable"],
    ["sqlite", bytes("SQLite format 3", 0), "sqlite", "application/vnd.sqlite3"],
  ];
  for (const [name, head, ext, mime] of cases) {
    it(`detects ${name}`, () => {
      const r = eng.detect(pad(head));
      expect(r?.ext).toBe(ext);
      expect(r?.mime).toBe(mime);
      expect(r?.label.length).toBeGreaterThan(0);
    });
  }

  it("does not misread RIFF/ftyp variants", () => {
    expect(eng.detect(pad(bytes("RIFF", 0, 0, 0, 0, "AVI LIST")))?.ext).toBe("avi");
    expect(eng.detect(pad(bytes(0, 0, 0, 0x14, "ftypqt  ")))?.ext).toBe("mov");
  });

  it("returns null for empty, too short or unknown data (no out-of-bounds reads)", () => {
    expect(eng.detect(new Uint8Array(0))).toBeNull();
    expect(eng.detect(bytes(0x89, "PN"))).toBeNull();
    expect(eng.detect(bytes("RIFF"))).toBeNull();
    expect(eng.detect(pad(enc("hello world, just text")))).toBeNull();
  });
});

describe("binary engine: compare", () => {
  it("equal buffers", () => {
    expect(eng.compare(enc("abc"), enc("abc"))).toEqual({ equal: true, firstDiff: -1, diffCount: 0 });
  });
  it("finds the first differing byte and counts differences", () => {
    expect(eng.compare(enc("abcdef"), enc("abXdeY"))).toEqual({ equal: false, firstDiff: 2, diffCount: 2 });
  });
  it("length mismatch counts extra bytes as differences", () => {
    expect(eng.compare(enc("abc"), enc("abcde"))).toEqual({ equal: false, firstDiff: 3, diffCount: 2 });
    expect(eng.compare(new Uint8Array(0), enc("x"))).toEqual({ equal: false, firstDiff: 0, diffCount: 1 });
  });
  it("repeated calls do not leak WASM memory", () => {
    const a = new Uint8Array(1 << 20), b = new Uint8Array(1 << 20);
    for (let i = 0; i < 300; i++) eng.compare(a, b); // 600 MiB total if leaked
    expect(eng.compare(a, b).equal).toBe(true);
  });
});
