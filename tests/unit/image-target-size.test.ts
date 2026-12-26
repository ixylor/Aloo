import { describe, it, expect } from "vitest";
import { compressToTarget, fitDimensions } from "../../apps/web/src/lib/target-size";

// Fake encoder: size grows with quality and with pixel count (scale^2), like real JPEG/WebP.
function fakeEncoder(base = 10000, perQ = 90000) {
  const calls: { q: number; s: number }[] = [];
  const encode = async (q: number, s: number) => {
    calls.push({ q, s });
    return new Blob([new Uint8Array(Math.round(s * s * (base + perQ * q)))]);
  };
  return { encode, calls };
}

describe("compressToTarget (compress a photo to under N KB)", () => {
  it("finds a quality that lands just under the target", async () => {
    const { encode } = fakeEncoder();
    const r = await compressToTarget(encode, { targetBytes: 50000 });
    expect(r.hitTarget).toBe(true);
    expect(r.blob.size).toBeLessThanOrEqual(50000);
    expect(r.blob.size).toBeGreaterThan(45000); // not needlessly small
    expect(r.scale).toBe(1);
  });

  it("keeps full quality when the file already fits", async () => {
    const { encode } = fakeEncoder();
    const r = await compressToTarget(encode, { targetBytes: 10_000_000 });
    expect(r.quality).toBeGreaterThanOrEqual(0.9);
    expect(r.scale).toBe(1);
    expect(r.hitTarget).toBe(true);
  });

  it("shrinks the dimensions when even the lowest quality is too big", async () => {
    const { encode } = fakeEncoder();
    const r = await compressToTarget(encode, { targetBytes: 5000 });
    expect(r.hitTarget).toBe(true);
    expect(r.blob.size).toBeLessThanOrEqual(5000);
    expect(r.scale).toBeLessThan(1);
  });

  it("does not shrink dimensions when allowDownscale is false", async () => {
    const { encode } = fakeEncoder();
    const r = await compressToTarget(encode, { targetBytes: 5000, allowDownscale: false });
    expect(r.hitTarget).toBe(false);
    expect(r.scale).toBe(1);
  });

  it("reports failure honestly when the target is impossible", async () => {
    const encode = async () => new Blob([new Uint8Array(10000)]);
    const r = await compressToTarget(encode, { targetBytes: 100 });
    expect(r.hitTarget).toBe(false);
    expect(r.blob.size).toBe(10000);
  });

  it("respects a minimum size (forms that say 20–50 KB)", async () => {
    const { encode } = fakeEncoder();
    const r = await compressToTarget(encode, { targetBytes: 50 * 1024, minBytes: 20 * 1024 });
    expect(r.blob.size).toBeGreaterThanOrEqual(20 * 1024);
    expect(r.blob.size).toBeLessThanOrEqual(50 * 1024);
  });

  it("uses a bounded number of encodes", async () => {
    const { encode, calls } = fakeEncoder();
    await compressToTarget(encode, { targetBytes: 3000 });
    expect(calls.length).toBeLessThanOrEqual(24);
  });
});

describe("fitDimensions", () => {
  it("fits inside a box, keeping aspect ratio", () => {
    expect(fitDimensions(4000, 3000, { maxWidth: 1600, maxHeight: 1600 })).toEqual({ width: 1600, height: 1200 });
    expect(fitDimensions(3000, 4000, { maxWidth: 1600, maxHeight: 1600 })).toEqual({ width: 1200, height: 1600 });
  });
  it("never upscales and never returns 0", () => {
    expect(fitDimensions(800, 600, { maxWidth: 1600, maxHeight: 1600 })).toEqual({ width: 800, height: 600 });
    expect(fitDimensions(10000, 1, { maxWidth: 100, maxHeight: 100 })).toEqual({ width: 100, height: 1 });
  });
});
