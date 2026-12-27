import { describe, it, expect } from "vitest";
import { makePalette } from "../../apps/web/src/lib/palette";

type Pixel = [number, number, number, number?];
const pixels = (...runs: [Pixel, number][]) => {
  const out: number[] = [];
  for (const [[r, g, b, a = 255], count] of runs) for (let i = 0; i < count; i++) out.push(r, g, b, a);
  return new Uint8ClampedArray(out);
};
const total = (colors: { share: number }[]) => colors.reduce((sum, { share }) => sum + share, 0);

describe("main colours of a photo", () => {
  it("finds flat colours exactly, biggest first, with their share", () => {
    const colors = makePalette(pixels([[255, 0, 0], 100], [[0, 0, 255], 300], [[250, 250, 250], 600]), 5);
    expect(colors.map(({ rgb }) => rgb)).toEqual([{ r: 250, g: 250, b: 250 }, { r: 0, g: 0, b: 255 }, { r: 255, g: 0, b: 0 }]);
    expect(colors.map(({ share }) => share)).toEqual([0.6, 0.3, 0.1]);
  });

  it("gives as many different colours as asked when the photo has enough", () => {
    const data = new Uint8ClampedArray(64 * 64 * 4);
    for (let i = 0; i < 64 * 64; i++) data.set([(i % 64) * 4, Math.floor(i / 64) * 4, 128, 255], i * 4);
    for (const count of [5, 6, 7, 8]) {
      const colors = makePalette(data, count);
      expect(colors).toHaveLength(count);
      expect(new Set(colors.map(({ rgb }) => `${rgb.r},${rgb.g},${rgb.b}`)).size).toBe(count);
      expect(total(colors)).toBeCloseTo(1, 10);
      for (const { rgb } of colors) for (const part of Object.values(rgb)) {
        expect(Number.isInteger(part) && part >= 0 && part <= 255).toBe(true);
      }
      for (let i = 1; i < colors.length; i++) expect(colors[i].share).toBeLessThanOrEqual(colors[i - 1].share);
    }
  });

  it("keeps a small bright area in a mostly grey photo", () => {
    const greys: [Pixel, number][] = Array.from({ length: 100 }, (_, i) => [[60 + i, 60 + i, 60 + i], 95]);
    const colors = makePalette(pixels(...greys, [[230, 20, 30], 500]), 5);
    expect(colors.some(({ rgb }) => rgb.r > 200 && rgb.g < 60 && rgb.b < 60)).toBe(true);
  });

  it("leaves out see-through parts", () => {
    const colors = makePalette(pixels([[0, 255, 0, 0], 900], [[10, 20, 30], 100]), 5);
    expect(colors).toEqual([{ rgb: { r: 10, g: 20, b: 30 }, share: 1 }]);
    expect(makePalette(pixels([[0, 255, 0, 0], 50]), 5)).toEqual([]);
    expect(makePalette(new Uint8ClampedArray(), 5)).toEqual([]);
  });

  it("gives the same answer every time and does not change the photo", () => {
    const data = pixels([[1, 2, 3], 10], [[200, 100, 50], 10], [[90, 90, 200], 10], [[91, 90, 200], 10]);
    const before = data.slice();
    expect(makePalette(data, 6)).toEqual(makePalette(data, 6));
    expect(data).toEqual(before);
  });
});
