import { describe, it, expect, beforeAll } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { createMaskEngine, edit, type MaskEngine } from "../../engines/mask/js/mask";

const WASM = "engines/mask/build/mask.wasm";
let engine: MaskEngine;

beforeAll(async () => {
  expect(existsSync(WASM), "run `pnpm build:wasm` first").toBe(true);
  engine = await createMaskEngine(readFileSync(WASM));
});

/** A red circle on a light grey background, with a little noise. */
function circlePhoto(width: number, height: number) {
  const rgba = new Uint8ClampedArray(width * height * 4);
  const truth = new Uint8Array(width * height);
  let seed = 7;
  const noise = () => ((seed = (seed * 1103515245 + 12345) >>> 0) >>> 16) % 7 - 3;
  const radius = Math.min(width, height) * 0.3;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const inside = (x - width / 2) ** 2 + (y - height / 2) ** 2 <= radius * radius;
      truth[i] = inside ? 255 : 0;
      const [r, g, b] = inside ? [210, 30, 40] : [222, 222, 222];
      rgba.set([r + noise(), g + noise(), b + noise(), 255], i * 4);
    }
  }
  return { rgba, truth };
}

function iou(mask: Uint8Array, truth: Uint8Array) {
  let both = 0, either = 0;
  for (let i = 0; i < mask.length; i++) {
    const a = mask[i] >= 128, b = truth[i] >= 128;
    if (a && b) both++;
    if (a || b) either++;
  }
  return both / either;
}

describe("mask engine (C -> WASM)", () => {
  it("finds a plain background", () => {
    const { rgba, truth } = circlePhoto(160, 120);
    const { mask, colours } = engine.plainMask(rgba, 160, 120);
    expect(colours).toHaveLength(1);
    expect(Math.abs(colours[0][0] - 222)).toBeLessThanOrEqual(2);
    expect(iou(mask, truth)).toBeGreaterThan(0.95);
    expect(mask[0]).toBe(0);
    expect(mask[60 * 160 + 80]).toBe(255);
  });

  it("says when there is no plain background", () => {
    let seed = 3;
    const rgba = new Uint8ClampedArray(64 * 64 * 4).map((_, i) => (i % 4 === 3 ? 255 : (seed = (seed * 1103515245 + 12345) >>> 0) >>> 24));
    const { mask, colours } = engine.plainMask(rgba, 64, 64, { tolerance: 8 });
    expect(colours).toHaveLength(0);
    expect(mask.every((value) => value === 255)).toBe(true);
  });

  it("softens a hard mask along the photo's edges", () => {
    const { rgba, truth } = circlePhoto(160, 120);
    const soft = engine.guidedFilter(rgba, truth, 160, 120, { radius: 4, eps: 1e-3 });
    expect(soft).toHaveLength(truth.length);
    expect(soft[0]).toBeLessThan(5);
    expect(soft[60 * 160 + 80]).toBeGreaterThan(250);
    expect(iou(soft, truth)).toBeGreaterThan(0.95);
  });

  it("grows, shrinks and tidies masks", () => {
    const dot = new Uint8Array(20 * 20);
    dot[10 * 20 + 10] = 255;
    const grown = engine.morph(dot, 20, 20, 1);
    expect(grown.filter((v) => v === 255)).toHaveLength(9);
    expect(engine.morph(grown, 20, 20, -1).filter((v) => v === 255)).toHaveLength(1);
    const { mask, removed } = engine.removeIslands(grown, 20, 20, 10);
    expect(removed).toBe(1);
    expect(mask.every((v) => v === 0)).toBe(true);
    const resized = engine.resizeMask(new Uint8Array([0, 255]), 2, 1, 8, 1);
    expect(resized[0]).toBe(0);
    expect(resized[7]).toBe(255);
    expect(resized[3]).toBeGreaterThan(0);
    expect(resized[3]).toBeLessThan(255);
  });

  it("keeps a photo open for editing, with brush strokes that can be undone", () => {
    const { rgba } = circlePhoto(200, 150);
    const session = engine.openSession(rgba, 200, 150);
    expect(session.findPlain()).toBe(1);
    session.refine();
    const area = session.coverage();
    expect(area).toBeGreaterThan(0.19);
    expect(area).toBeLessThan(0.23);

    const rect = { x: 80, y: 55, width: 41, height: 41 };
    const saved = session.readEdits(rect);
    const changed = session.paint(100, 75, 100, 75, 20, edit.erase)!;
    expect(changed.x).toBeLessThanOrEqual(80);
    expect(session.coverage()).toBeLessThan(area - 0.03);
    const row = session.compose(75, 1);
    expect(row).toHaveLength(200 * 4);
    expect(row[100 * 4 + 3]).toBe(0);
    expect(row[3]).toBe(0);
    session.writeEdits(rect, saved);
    expect(session.coverage()).toBeCloseTo(area, 5);
    expect(session.compose(75, 1)[100 * 4 + 3]).toBe(255);

    const { rect: whole, pixels } = session.preview(100, 75);
    expect(whole).toEqual({ x: 0, y: 0, width: 100, height: 75 });
    expect(pixels[3]).toBe(0);
    expect(pixels[(37 * 100 + 50) * 4 + 3]).toBe(255);
    const original = session.preview(100, 75, { x: 0, y: 0, width: 2, height: 2 }, true);
    expect(original.pixels).toHaveLength(16);
    expect(original.pixels[3]).toBe(255);

    // A mask from another source, at a lower resolution.
    session.setBase(new Uint8Array(4).fill(255), 2, 2);
    session.refine({ smooth: false });
    expect(session.coverage()).toBe(1);
    expect(session.colours).toEqual([]);
    session.close();
    expect(() => session.coverage()).toThrow(/closed/);

    // Memory is reused for the next photo.
    engine.openSession(rgba, 200, 150).close();
    const grownOnce = engine.memoryBytes();
    for (let i = 0; i < 3; i++) engine.openSession(rgba, 200, 150).close();
    expect(engine.memoryBytes()).toBe(grownOnce);
  });

  it("refuses sizes it cannot handle", () => {
    expect(() => engine.plainMask(new Uint8Array(0), 0, 0)).toThrow(RangeError);
    expect(() => engine.plainMask(new Uint8Array(16), 3, 1)).toThrow(RangeError);
    expect(() => engine.plainMask(new Uint8Array(4), 40000, 1)).toThrow(RangeError);
    expect(() => engine.guidedFilter(new Uint8Array(16), new Uint8Array(4), 2, 2, { radius: 0 })).toThrow(RangeError);
    expect(() => engine.morph(new Uint8Array(4), 2, 2, 100)).toThrow(RangeError);
    expect(() => engine.resizeMask(new Uint8Array(3), 2, 2, 4, 4)).toThrow(RangeError);
    const session = engine.openSession(new Uint8Array(16), 2, 2);
    expect(() => session.paint(Number.NaN, 0, 1, 1, 2, edit.keep)).toThrow(RangeError);
    expect(session.paint(-50, -50, -40, -40, 2, edit.keep)).toBeNull();
    expect(() => session.compose(1, 2)).toThrow(RangeError);
    session.close();
  });
});
