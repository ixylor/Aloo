import { describe, it, expect } from "vitest";
import { projection, usableCorners, warp, type Corners } from "../../apps/web/src/lib/warp";

const square = (width: number, height: number): Corners => [{ x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: height }, { x: 0, y: height }];
const card: Corners = [{ x: 120, y: 80 }, { x: 690, y: 130 }, { x: 640, y: 500 }, { x: 90, y: 430 }];

describe("straightening a photo by its four corners", () => {
  it("puts each corner of the result exactly on the corner the person marked", () => {
    const at = projection(card, 1011, 638);
    for (const [i, corner] of square(1011, 638).entries()) {
      const { x, y } = at(corner.x, corner.y);
      expect(x).toBeCloseTo(card[i].x, 6);
      expect(y).toBeCloseTo(card[i].y, 6);
    }
    // Straight lines stay straight: the diagonals still cross at the same spot.
    const middle = at(505.5, 319);
    const cross = (a: number, b: number, t: number) => ({ x: card[a].x + (card[b].x - card[a].x) * t, y: card[a].y + (card[b].y - card[a].y) * t });
    const best = Array.from({ length: 10001 }, (_, i) => cross(0, 2, i / 10000)).reduce((near, p) => Math.hypot(p.x - middle.x, p.y - middle.y) < Math.hypot(near.x - middle.x, near.y - middle.y) ? p : near);
    expect(Math.hypot(best.x - middle.x, best.y - middle.y)).toBeLessThan(.1);
  });

  it("changes nothing when the corners are the photo's own corners", () => {
    const width = 12, height = 7, data = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < width * height; i++) data.set([(i * 7) % 256, (i * 13) % 256, (i * 29) % 256, 255], i * 4);
    expect(warp({ data, width, height }, square(width, height), width, height)).toEqual(data);
  });

  it("brings a tilted card upright, smoothly and without pulling in the table around it", () => {
    const width = 800, height = 600, data = new Uint8ClampedArray(width * height * 4).fill(255);
    const at = projection(card, 100, 60);
    for (let i = 0; i < width * height; i++) data.set([90, 90, 90], i * 4);
    // Paint the card finely: left half red, right half blue.
    for (let u = 0; u <= 100; u += .05) for (let v = 0; v <= 60; v += .05) {
      const { x, y } = at(u, v);
      data.set(u < 50 ? [220, 0, 0] : [0, 0, 220], (Math.min(height - 1, Math.floor(y)) * width + Math.min(width - 1, Math.floor(x))) * 4);
    }
    const out = warp({ data, width, height }, card, 200, 120);
    const pixel = (x: number, y: number) => [...out.slice((y * 200 + x) * 4, (y * 200 + x) * 4 + 3)];
    for (const [x, y] of [[4, 4], [4, 115], [90, 60]]) expect(pixel(x, y)).toEqual([220, 0, 0]);
    for (const [x, y] of [[195, 4], [195, 115], [110, 60]]) expect(pixel(x, y)).toEqual([0, 0, 220]);
  });

  it("refuses corners that are crossed, folded, tiny or outside the photo", () => {
    const [a, b, c, d] = card;
    expect(usableCorners(card, 800, 600)).toBe(true);
    expect(usableCorners(square(800, 600), 800, 600)).toBe(true);
    expect(usableCorners([b, a, c, d], 800, 600)).toBe(false);
    expect(usableCorners([a, b, { x: 200, y: 150 }, d], 800, 600)).toBe(false);
    expect(usableCorners([a, a, a, a], 800, 600)).toBe(false);
    expect(usableCorners([a, b, { x: 900, y: 500 }, d], 800, 600)).toBe(false);
    expect(usableCorners([a, b, { x: NaN, y: 500 }, d], 800, 600)).toBe(false);
  });
});
