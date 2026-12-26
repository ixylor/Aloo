import { describe, it, expect } from "vitest";
import { readImageSize } from "../../apps/web/src/lib/image-header";
import { compressToTarget } from "../../apps/web/src/lib/target-size";

// readImageSize(bytes): width/height from the file header only (no decoding), or null.
// Lets the worker refuse giant images BEFORE createImageBitmap allocates gigabytes.
const be32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const le16 = (n: number) => [n & 255, (n >> 8) & 255];
const le24 = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255];

describe("readImageSize (header only)", () => {
  it("PNG (IHDR)", () => {
    const b = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, ...be32(30000), ...be32(30000), 8, 6, 0, 0, 0]);
    expect(readImageSize(b)).toEqual({ width: 30000, height: 30000, type: "png" });
  });
  it("JPEG (SOF0 after other segments)", () => {
    const b = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, ...new Array(14).fill(0), 0xff, 0xc0, 0, 17, 8, ...[0x0b, 0xb8], ...[0x0f, 0xa0], 3, ...new Array(9).fill(0)]);
    expect(readImageSize(b)).toEqual({ width: 4000, height: 3000, type: "jpeg" });
  });
  it("JPEG progressive (SOF2)", () => {
    const b = new Uint8Array([0xff, 0xd8, 0xff, 0xc2, 0, 17, 8, 0, 100, 0, 200, 3, ...new Array(9).fill(0)]);
    expect(readImageSize(b)).toEqual({ width: 200, height: 100, type: "jpeg" });
  });
  it("WebP VP8X", () => {
    const b = new Uint8Array([..."RIFF"].map((c) => c.charCodeAt(0)).concat([0, 0, 0, 0], [..."WEBPVP8X"].map((c) => c.charCodeAt(0)), [10, 0, 0, 0, 0, 0, 0, 0], le24(5999), le24(3999)));
    expect(readImageSize(b)).toEqual({ width: 6000, height: 4000, type: "webp" });
  });
  it("GIF", () => {
    const b = new Uint8Array([..."GIF89a"].map((c) => c.charCodeAt(0)).concat(le16(640), le16(480)));
    expect(readImageSize(b)).toEqual({ width: 640, height: 480, type: "gif" });
  });
  it("returns null for truncated or unknown data", () => {
    expect(readImageSize(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBeNull();
    expect(readImageSize(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 200]))).toBeNull();
    expect(readImageSize(new Uint8Array(0))).toBeNull();
  });
});

function fake() {
  let calls = 0;
  const encode = async (q: number, s: number) => { calls++; return new Blob([new Uint8Array(Math.round(s * s * (10000 + 90000 * q)))]); };
  return { encode, calls: () => calls };
}

describe("compressToTarget: never worse than doing nothing", () => {
  it("never returns a file larger than the original", async () => {
    const { encode } = fake();
    const r = await compressToTarget(encode, { targetBytes: 100_000, originalBytes: 40_000 });
    expect(r.blob.size).toBeLessThanOrEqual(40_000);
  });
  it("stops shrinking at minScale and does not re-encode the same size", async () => {
    const { encode, calls } = fake();
    const r = await compressToTarget(encode, { targetBytes: 500, minScale: 0.5 });
    expect(r.scale).toBeGreaterThanOrEqual(0.5);
    expect(r.hitTarget).toBe(false);
    expect(calls()).toBeLessThanOrEqual(12);
  });
});
