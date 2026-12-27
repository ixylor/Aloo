import { describe, it, expect } from "vitest";
import { collageLayouts, placeCollage } from "../../apps/web/src/lib/collage";

describe("collage layouts", () => {
  it("offers at least two different layouts for 2 to 9 photos, each with a place for every photo", () => {
    for (let count = 2; count <= 9; count++) {
      const layouts = collageLayouts(count);
      expect(layouts.length).toBeGreaterThanOrEqual(2);
      expect(new Set(layouts.map(({ id }) => id)).size).toBe(layouts.length);
      expect(new Set(layouts.map(({ cells }) => JSON.stringify(cells))).size).toBe(layouts.length);
      for (const { cells, name } of layouts) { expect(cells).toHaveLength(count); expect(name.length).toBeGreaterThan(2); }
    }
    expect(collageLayouts(1)).toEqual([]);
    expect(collageLayouts(10)).toEqual([]);
  });

  it("fills the picture exactly: whole pixels, even gaps, nothing overlapping or left empty", () => {
    for (let count = 2; count <= 9; count++) for (const { cells } of collageLayouts(count)) for (const [width, height] of [[2400, 2400], [1800, 2400], [1001, 777]]) for (const gap of [0, 20]) {
      const boxes = placeCollage(cells, width, height, gap);
      let covered = 0;
      for (const [i, a] of boxes.entries()) {
        expect(Object.values(a).every(Number.isInteger)).toBe(true);
        expect(a.width).toBeGreaterThan(20); expect(a.height).toBeGreaterThan(20);
        expect(a.x >= gap && a.y >= gap && a.x + a.width <= width - gap && a.y + a.height <= height - gap).toBe(true);
        covered += a.width * a.height;
        for (const b of boxes.slice(i + 1)) expect(Math.max(Math.max(a.x, b.x) - Math.min(a.x + a.width, b.x + b.width), Math.max(a.y, b.y) - Math.min(a.y + a.height, b.y + b.height))).toBeGreaterThanOrEqual(gap - 1);
      }
      if (!gap) expect(covered).toBe(width * height);
      expect(Math.min(...boxes.map(({ x }) => x))).toBe(gap); expect(Math.min(...boxes.map(({ y }) => y))).toBe(gap);
      expect(Math.max(...boxes.map(({ x, width }) => x + width))).toBe(width - gap); expect(Math.max(...boxes.map(({ y, height }) => y + height))).toBe(height - gap);
    }
  });

  it("refuses a gap that leaves no room", () => {
    const [{ cells }] = collageLayouts(9);
    expect(() => placeCollage(cells, 100, 100, 40)).toThrow();
    expect(() => placeCollage(cells, 100, 100, -1)).toThrow();
    expect(() => placeCollage(cells, NaN, 100, 0)).toThrow();
  });
});
