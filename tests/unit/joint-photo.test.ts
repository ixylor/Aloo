import { describe, it, expect } from "vitest";
import { jointLayout, type JointKind } from "../../apps/web/src/lib/joint-photo";

type Box = { x: number; y: number; width: number; height: number };
const apart = (a: Box, b: Box) => a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;

describe("two pictures in one form photo", () => {
  it("side by side: equal halves", () => {
    const { first, second, caption } = jointLayout("side", { width: 600, height: 400, gap: 0, lines: 0 });
    expect(first).toEqual({ x: 0, y: 0, width: 300, height: 400 });
    expect(second).toEqual({ x: 300, y: 0, width: 300, height: 400 });
    expect(caption).toBeUndefined();
    const odd = jointLayout("side", { width: 601, height: 400, gap: 10, lines: 0 });
    expect(Math.abs(odd.first.width - odd.second.width)).toBeLessThanOrEqual(1);
    expect(odd.second.x - (odd.first.x + odd.first.width)).toBe(10);
  });

  it("photo with signature: the signature sits under the photo, across the full width", () => {
    const { first, second } = jointLayout("signature", { width: 413, height: 650, gap: 0, lines: 0 });
    expect(first).toMatchObject({ x: 0, y: 0, width: 413 });
    expect(second).toMatchObject({ x: 0, width: 413, y: first.height });
    expect(first.height).toBeGreaterThan(second.height * 2);
    expect(first.height + second.height).toBe(650);
  });

  it("name and date get their own strip at the bottom, taller for two lines", () => {
    for (const kind of ["side", "signature"] as const) {
      const one = jointLayout(kind, { width: 600, height: 600, gap: 0, lines: 1 }).caption!;
      const two = jointLayout(kind, { width: 600, height: 600, gap: 0, lines: 2 }).caption!;
      expect(two.height).toBeGreaterThan(one.height);
      for (const box of [one, two]) expect([box.x, box.width, box.y + box.height]).toEqual([0, 600, 600]);
    }
  });

  it("whole pixels, inside the picture, never on top of each other", () => {
    for (const kind of ["side", "signature"] as JointKind[]) for (const [width, height] of [[600, 400], [413, 650], [201, 99], [40, 40], [2000, 1500]]) {
      for (const gap of [0, 7]) for (const lines of [0, 1, 2] as const) {
        const layout = jointLayout(kind, { width, height, gap, lines });
        const boxes = [layout.first, layout.second, ...(layout.caption ? [layout.caption] : [])];
        for (const box of boxes) {
          expect(Object.values(box).every(Number.isInteger), JSON.stringify({ kind, width, height, gap, lines, box })).toBe(true);
          expect(box.width).toBeGreaterThan(0);
          expect(box.height).toBeGreaterThan(0);
          expect(box.x >= 0 && box.y >= 0 && box.x + box.width <= width && box.y + box.height <= height).toBe(true);
        }
        for (const [i, a] of boxes.entries()) for (const b of boxes.slice(i + 1)) expect(apart(a, b)).toBe(true);
      }
    }
  });

  it("refuses sizes that can't hold both pictures", () => {
    for (const size of [{ width: 0, height: 100 }, { width: NaN, height: 100 }, { width: 100.5, height: 100 }, { width: 5000, height: 5000 }]) {
      expect(() => jointLayout("side", { ...size, gap: 0, lines: 0 })).toThrow();
    }
  });
});
