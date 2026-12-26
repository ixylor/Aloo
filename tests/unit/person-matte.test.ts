import { describe, it, expect } from "vitest";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import {
  inputTensor, isGzip, joinParts, matteSize, matteToMask, megabytes, sha256Hex,
} from "../../apps/web/src/lib/person-matte";

describe("person matte: sizes", () => {
  it("scales the long side to 512, keeps the aspect, and pads to multiples of 32", () => {
    expect(matteSize(4000, 3000)).toEqual({ width: 512, height: 384, paddedWidth: 512, paddedHeight: 384 });
    expect(matteSize(1080, 1920)).toEqual({ width: 288, height: 512, paddedWidth: 288, paddedHeight: 512 });
    expect(matteSize(1000, 333)).toEqual({ width: 512, height: 170, paddedWidth: 512, paddedHeight: 192 });
  });

  it("never scales a small photo up, and pads tiny ones to one block", () => {
    expect(matteSize(300, 200)).toEqual({ width: 300, height: 200, paddedWidth: 320, paddedHeight: 224 });
    expect(matteSize(1, 1)).toEqual({ width: 1, height: 1, paddedWidth: 32, paddedHeight: 32 });
  });

  it("refuses an empty photo", () => {
    expect(() => matteSize(0, 10)).toThrow(RangeError);
  });
});

describe("person matte: input tensor", () => {
  it("is channels first, scaled to -1…1, with the edges repeated into the padding", () => {
    const size = { width: 2, height: 1, paddedWidth: 3, paddedHeight: 2 };
    // Two pixels: black, then (255, 127.5-ish, 51).
    const rgba = new Uint8ClampedArray([0, 0, 0, 255, 255, 128, 51, 255]);
    const tensor = inputTensor(rgba, size);
    expect(tensor).toHaveLength(3 * 3 * 2);
    const plane = 6;
    // Red plane, row 0: black, the second pixel, then the second pixel repeated.
    expect([...tensor.subarray(0, 3)]).toEqual([-1, 1, 1]);
    // Row 1 repeats row 0.
    expect([...tensor.subarray(3, 6)]).toEqual([-1, 1, 1]);
    expect(tensor[plane + 1]).toBeCloseTo(128 / 127.5 - 1, 6);
    expect(tensor[2 * plane + 1]).toBeCloseTo(51 / 127.5 - 1, 6);
    expect(tensor[2 * plane + 5]).toBeCloseTo(51 / 127.5 - 1, 6);
  });

  it("checks the pixel count", () => {
    expect(() => inputTensor(new Uint8Array(4), matteSize(2, 2))).toThrow(RangeError);
  });
});

describe("person matte: output", () => {
  it("crops the padding away and maps 0…1 to 0…255, clamping strays", () => {
    const size = { width: 2, height: 2, paddedWidth: 3, paddedHeight: 3 };
    const matte = new Float32Array([0, 1, 9, 0.5, -0.2, 9, 9, 9, 9]);
    expect([...matteToMask(matte, size)]).toEqual([0, 255, 128, 0]);
  });

  it("keeps an upright layout for a tall photo", () => {
    const size = matteSize(1, 40);
    const matte = new Float32Array(size.paddedWidth * size.paddedHeight);
    matte[39 * size.paddedWidth] = 1;
    const mask = matteToMask(matte, size);
    expect(mask).toHaveLength(40);
    expect(mask[39]).toBe(255);
    expect(mask[38]).toBe(0);
  });
});

describe("person matte: downloaded files", () => {
  it("joins parts in order and refuses missing or extra bytes", () => {
    const whole = Uint8Array.from({ length: 1000 }, (_, i) => (i * 7) & 255);
    const parts = [whole.subarray(0, 400), whole.subarray(400, 800), whole.subarray(800)];
    expect(joinParts(parts, 1000)).toEqual(whole);
    expect(() => joinParts(parts.slice(0, 2), 1000)).toThrow(/missing/);
    expect(() => joinParts(parts, 900)).toThrow(/larger/);
  });

  it("hashes with SHA-256 like Node does", async () => {
    const bytes = new TextEncoder().encode("Alloo");
    expect(await sha256Hex(bytes)).toBe(createHash("sha256").update(bytes).digest("hex"));
    expect(await sha256Hex(new Uint8Array())).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  });

  it("spots gzip data and writes plain sizes", () => {
    expect(isGzip(new Uint8Array([0x1f, 0x8b, 8]))).toBe(true);
    expect(isGzip(new Uint8Array([0, 0x61, 0x73, 0x6d]))).toBe(false);
    expect(megabytes(12_984_781)).toBe("13 MB");
    expect(megabytes(1)).toBe("1 MB");
  });
});

const manifestPath = "apps/web/src/generated/model-manifest.json";
describe.skipIf(!existsSync(manifestPath))("person finder files (after `pnpm build:wasm`)", () => {
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const file = (url: string) => readFileSync(`apps/web/public${url}`);

  it("serves the model in parts of at most 20 MiB that join to the pinned file", () => {
    const parts = manifest.model.parts.map((part: { url: string; bytes: number; sha256: string }) => {
      const bytes = file(part.url);
      expect(bytes.length).toBe(part.bytes);
      expect(bytes.length).toBeLessThanOrEqual(20 * 1024 * 1024);
      expect(createHash("sha256").update(bytes).digest("hex")).toBe(part.sha256);
      return bytes;
    });
    const whole = joinParts(parts, manifest.model.bytes);
    expect(createHash("sha256").update(whole).digest("hex")).toBe(manifest.model.sha256);
    expect(manifest.model.sha256).toBe("25f165da9bfd30830a575f1f0490f1acd995975cb349bc02f3d79332e1fe5cf6");
  });

  it("keeps every runtime file small enough to serve, with a content-hashed name", () => {
    for (const path of ["cpu", "gpu"]) {
      const { module, wasm } = manifest[path];
      for (const url of [module, wasm.url]) {
        expect(url).toMatch(/^\/models\/[\w-]+\.[0-9a-f]{16}\.(?:mjs|bin)$/);
        expect(file(url).length).toBeLessThanOrEqual(20 * 1024 * 1024);
      }
    }
  });
});
