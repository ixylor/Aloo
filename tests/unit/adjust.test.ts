import { describe, it, expect } from "vitest";
import { adjustPixels, createAdjustment, isNeutral, neutral, type Adjustments } from "../../apps/web/src/lib/adjust";

const make = (width: number, height: number, at: (x: number, y: number) => [number, number, number, number?]) => {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const [r, g, b, a = 255] = at(x, y);
    data.set([r, g, b, a], (y * width + x) * 4);
  }
  return data;
};
/** adjustPixels returns new pixels and leaves the input alone. `scale` is preview width / photo width. */
const run = (data: Uint8ClampedArray, width: number, height: number, change: Partial<Adjustments>, scale = 1) =>
  adjustPixels(data, width, height, { ...neutral, ...change }, scale);
const pixel = (data: Uint8ClampedArray, width: number, x: number, y: number) => [...data.slice((y * width + x) * 4, (y * width + x) * 4 + 4)];
const photo = make(24, 16, (x, y) => [x * 10, y * 15, (x * y) % 256, 255 - x]);

describe("adjusting a photo", () => {
  it("changes nothing at the starting settings, and never changes the original", () => {
    expect(isNeutral(neutral)).toBe(true);
    expect(isNeutral({ ...neutral, blur: 1 })).toBe(false);
    const before = photo.slice();
    expect(run(photo, 24, 16, {})).toEqual(photo);
    run(photo, 24, 16, { brightness: 50, contrast: 20, saturation: -40, blur: 30, sharpen: 30, blackAndWhite: true });
    expect(photo).toEqual(before);
  });

  it("brightness goes to black and to white at the ends, and is steady between", () => {
    const grey = make(1, 1, () => [100, 120, 140]);
    let last = -1;
    for (let brightness = -100; brightness <= 100; brightness += 10) {
      const [value] = pixel(run(grey, 1, 1, { brightness }), 1, 0, 0);
      expect(value).toBeGreaterThanOrEqual(last);
      last = value;
    }
    expect(pixel(run(grey, 1, 1, { brightness: -100 }), 1, 0, 0)).toEqual([0, 0, 0, 255]);
    expect(pixel(run(grey, 1, 1, { brightness: 100 }), 1, 0, 0)).toEqual([255, 255, 255, 255]);
  });

  it("contrast pulls dark and light apart, or flattens to middle grey", () => {
    const two = make(2, 1, (x) => (x ? [180, 180, 180] : [70, 70, 70]));
    const more = run(two, 2, 1, { contrast: 40 });
    expect(more[0]).toBeLessThan(70);
    expect(more[4]).toBeGreaterThan(180);
    const flat = run(two, 2, 1, { contrast: -100 });
    expect(Math.abs(flat[0] - 128)).toBeLessThanOrEqual(1);
    expect(flat[4]).toBe(flat[0]);
  });

  it("black and white looks the same as no colour, and keeps greys as they are", () => {
    const grey = run(photo, 24, 16, { blackAndWhite: true });
    expect(grey).toEqual(run(photo, 24, 16, { saturation: -100 }));
    for (let i = 0; i < grey.length; i += 4) expect(new Set([grey[i], grey[i + 1], grey[i + 2]]).size).toBe(1);
    expect(pixel(run(make(1, 1, () => [90, 90, 90]), 1, 1, { saturation: 100 }), 1, 0, 0)).toEqual([90, 90, 90, 255]);
    // Green looks lighter than blue.
    const pair = run(make(2, 1, (x) => (x ? [0, 0, 255] : [0, 255, 0])), 2, 1, { blackAndWhite: true });
    expect(pair[0]).toBeGreaterThan(pair[4]);
  });

  it("blur softens an edge evenly, keeps flat areas, and has no dark rim", () => {
    const edge = make(40, 10, (x) => (x < 20 ? [0, 0, 0] : [200, 200, 200]));
    const soft = run(edge, 40, 10, { blur: 50 }, 1);
    expect(pixel(soft, 40, 19, 5)[0]).toBeGreaterThan(20);
    expect(pixel(soft, 40, 20, 5)[0]).toBeLessThan(180);
    for (let x = 1; x < 40; x++) expect(pixel(soft, 40, x, 5)[0]).toBeGreaterThanOrEqual(pixel(soft, 40, x - 1, 5)[0]);
    const flat = make(12, 12, () => [77, 88, 99]);
    expect(run(flat, 12, 12, { blur: 100 })).toEqual(flat);
  });

  it("see-through pixels do not tint their neighbours when blurred", () => {
    const cut = make(20, 20, (x) => (x < 10 ? [0, 255, 0, 0] : [200, 0, 0, 255]));
    const soft = run(cut, 20, 20, { blur: 40 });
    for (let i = 0; i < soft.length; i += 4) if (soft[i + 3] > 8) expect(soft[i + 1]).toBeLessThan(12);
  });

  it("sharpen makes an edge steeper and leaves flat areas alone", () => {
    const ramp = make(20, 5, (x) => { const v = x < 9 ? 80 : x > 10 ? 160 : 120; return [v, v, v]; });
    const sharp = run(ramp, 20, 5, { sharpen: 60 });
    expect(pixel(sharp, 20, 8, 2)[0]).toBeLessThan(80);
    expect(pixel(sharp, 20, 11, 2)[0]).toBeGreaterThan(160);
    expect(pixel(sharp, 20, 0, 2)).toEqual([80, 80, 80, 255]);
  });

  it("a small preview is blurred less, so it looks like the full photo", () => {
    const edge = make(80, 4, (x) => (x < 40 ? [0, 0, 0] : [200, 200, 200]));
    const width = (data: Uint8ClampedArray) => { let count = 0; for (let x = 0; x < 80; x++) { const v = pixel(data, 80, x, 2)[0]; if (v > 5 && v < 195) count++; } return count; };
    expect(width(run(edge, 80, 4, { blur: 100 }, .25))).toBeLessThan(width(run(edge, 80, 4, { blur: 100 }, 1)));
  });

  it("handles one-pixel photos", () => {
    const one = make(1, 1, () => [10, 20, 30]);
    expect(run(one, 1, 1, { blur: 100, sharpen: 100 })).toEqual(one);
  });
});

describe("large photos are worked on in strips", () => {
  it("joins the strips without a seam", () => {
    const width = 60, height = 400;
    const data = make(width, height, (x, y) => [(x * 7 + y * 3) % 256, (y * y) % 256, x > 30 ? 220 : 30, y % 50 === 0 ? 120 : 255]);
    const { apply, overlap } = createAdjustment(width, height, { ...neutral, blur: 35, sharpen: 60, contrast: 25 });
    const whole = apply(data, width, height);
    const step = 90;
    let worst = 0;
    for (let start = 0; start < height; start += step) {
      const count = Math.min(step, height - start), from = Math.max(0, start - overlap), to = Math.min(height, start + count + overlap);
      const strip = apply(data.slice(from * width * 4, to * width * 4), width, to - from);
      for (let i = 0; i < count * width * 4; i++) worst = Math.max(worst, Math.abs(strip[(start - from) * width * 4 + i] - whole[start * width * 4 + i]));
    }
    expect(worst).toBeLessThanOrEqual(1);
  });
});
