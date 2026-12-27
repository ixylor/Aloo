import { describe, it, expect } from "vitest";
import { cleanInk, type InkOptions } from "../../apps/web/src/lib/ink";

type Pixel = [number, number, number];
const make = (width: number, height: number, at: (x: number, y: number) => Pixel) => {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set([...at(x, y), 255], (y * width + x) * 4);
  return { data, width, height };
};
const options: InkOptions = { kind: "signature", strength: 50, color: "keep" };
/** Paper lit from the left: bright on one side, in shadow on the other, with a little grain. */
const paper = (x: number, y: number, width: number): Pixel => {
  const light = 235 - 105 * x / width + ((x * 7 + y * 13) % 5) - 2;
  return [light, light - 3, light - 12];
};
/** Two pen strokes in a 400 x 200 photo: a bar across and a bar down. */
const stroke = (x: number, y: number) => (x >= 60 && x < 340 && y >= 90 && y < 98) || (x >= 200 && x < 208 && y >= 50 && y < 150);
const signature = make(400, 200, (x, y) => (stroke(x, y) ? paper(x, y, 400).map((v) => v * .28) as Pixel : paper(x, y, 400)));
const alpha = (data: Uint8ClampedArray, width: number, x: number, y: number) => data[(y * width + x) * 4 + 3];

describe("cleaning a signature or thumb impression", () => {
  it("removes paper and shadow completely, and keeps the pen strokes, even in the dark part", () => {
    const { data } = cleanInk(signature, options);
    let left = 0;
    for (let y = 0; y < 200; y++) for (let x = 0; x < 400; x++) {
      const near = [-3, 0, 3].some((dx) => [-3, 0, 3].some((dy) => stroke(x + dx, y + dy)));
      if (!near && alpha(data, 400, x, y) > 8) left++;
    }
    expect(left).toBe(0);
    for (const [x, y] of [[70, 94], [330, 94], [204, 60], [204, 140]]) expect(alpha(data, 400, x, y), `${x},${y}`).toBeGreaterThan(215);
  });

  it("finds the signature and ignores specks of dirt", () => {
    const dirty = make(400, 200, (x, y) => ((x === 10 && y === 10) || (x > 385 && x < 388 && y > 190 && y < 193) ? [20, 20, 20] : [...signature.data.slice((y * 400 + x) * 4, (y * 400 + x) * 4 + 3)] as Pixel));
    const { box } = cleanInk(dirty, options);
    expect(box).not.toBeNull();
    expect(Math.abs(box!.x - 60)).toBeLessThanOrEqual(4);
    expect(Math.abs(box!.y - 50)).toBeLessThanOrEqual(4);
    expect(Math.abs(box!.x + box!.width - 340)).toBeLessThanOrEqual(4);
    expect(Math.abs(box!.y + box!.height - 150)).toBeLessThanOrEqual(4);
  });

  it("keeps small separate parts, like the dot of an i", () => {
    const dotted = make(400, 200, (x, y) => (stroke(x, y) || (x >= 300 && x < 307 && y >= 60 && y < 67) ? [40, 40, 60] : [230, 230, 228]));
    expect(alpha(cleanInk(dotted, options).data, 400, 303, 63)).toBeGreaterThan(215);
  });

  it("says when there is nothing there", () => {
    expect(cleanInk(make(120, 80, () => [225, 224, 220]), options).box).toBeNull();
    expect(cleanInk(make(120, 80, (x, y) => paper(x, y, 120)), options).box).toBeNull();
    expect(cleanInk(make(1, 1, () => [0, 0, 0]), options).box).toBeNull();
  });

  it("can make the ink black or blue, or keep its own colour", () => {
    const blue = make(400, 200, (x, y) => (stroke(x, y) ? [40, 50, 150] : [235, 235, 232]));
    const at = (color: InkOptions["color"]) => { const { data } = cleanInk(blue, { ...options, color }); return [...data.slice((94 * 400 + 100) * 4, (94 * 400 + 100) * 4 + 3)]; };
    expect(at("black")).toEqual([0, 0, 0]);
    const [r, g, b] = at("blue");
    expect(b).toBeGreaterThan(110); expect(r).toBeLessThan(60); expect(g).toBeLessThan(80);
    const own = at("keep");
    expect(own[2]).toBeGreaterThan(own[0] + 60);
  });

  it("a stronger setting keeps less faint ink", () => {
    const faint = make(400, 200, (x, y) => (stroke(x, y) ? [185, 185, 185] : [235, 235, 235]));
    const seen = (strength: number) => alpha(cleanInk(faint, { ...options, strength }).data, 400, 100, 94);
    expect(seen(0)).toBeGreaterThan(seen(100));
    expect(seen(100)).toBeLessThan(40);
  });

  it("a thumb impression keeps its ridges apart, dark and light", () => {
    const inside = (x: number, y: number) => ((x - 100) / 60) ** 2 + ((y - 100) / 80) ** 2 < 1;
    const ridge = (x: number, y: number) => Math.floor(Math.hypot(x - 100, y - 130) / 4) % 2 === 0;
    const thumb = make(200, 200, (x, y) => (inside(x, y) && ridge(x, y) ? [70, 60, 130] : inside(x, y) ? [205, 203, 215] : [232, 232, 230]));
    const { data, box } = cleanInk(thumb, { ...options, kind: "thumb" });
    let dark = 0, darkCount = 0, light = 0, lightCount = 0;
    for (let y = 60; y < 140; y++) for (let x = 70; x < 130; x++) {
      if (ridge(x, y)) { dark += alpha(data, 200, x, y); darkCount++; } else { light += alpha(data, 200, x, y); lightCount++; }
    }
    expect(dark / darkCount - light / lightCount).toBeGreaterThan(110);
    expect(Math.abs(box!.width - 120)).toBeLessThanOrEqual(14);
    expect(Math.abs(box!.height - 160)).toBeLessThanOrEqual(14);
  });

  it("does not change the photo it was given, and handles a large one in reasonable time", () => {
    const before = signature.data.slice();
    cleanInk(signature, options);
    expect(signature.data).toEqual(before);
    const big = make(2000, 1000, (x, y) => (stroke(x / 5, y / 5) ? [40, 40, 50] : paper(x, y, 2000)));
    const start = performance.now();
    expect(cleanInk(big, options).box).not.toBeNull();
    expect(performance.now() - start).toBeLessThan(5000);
  });
});
