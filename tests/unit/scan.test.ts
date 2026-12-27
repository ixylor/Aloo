import { describe, it, expect } from "vitest";
import { cleanPage, findPage } from "../../apps/web/src/lib/scan";
import { projection, type Corners } from "../../apps/web/src/lib/warp";

type Pixel = [number, number, number];
const make = (width: number, height: number, at: (x: number, y: number) => Pixel) => {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set([...at(x, y), 255], (y * width + x) * 4);
  return { data, width, height };
};
const inside = ([a, b, c, d]: Corners, x: number, y: number) => {
  const side = (p: typeof a, q: typeof a) => (q.x - p.x) * (y - p.y) - (q.y - p.y) * (x - p.x);
  return side(a, b) >= 0 && side(b, c) >= 0 && side(c, d) >= 0 && side(d, a) >= 0;
};
const page: Corners = [{ x: 90, y: 60 }, { x: 330, y: 85 }, { x: 310, y: 470 }, { x: 60, y: 430 }];
const table = (x: number, y: number): Pixel => { const v = 70 + ((x * 5 + y * 3) % 23); return [v + 20, v + 5, v - 10]; };
/** Lines of text on the page, in page coordinates 0-100. */
const text = (u: number, v: number) => u > 12 && u < 88 && v > 10 && v < 90 && Math.floor(v / 3) % 2 === 0 && Math.floor(u * 1.7) % 3 !== 0;

const expectNear = (found: Corners | null, wanted: Corners, within: number) => {
  expect(found).not.toBeNull();
  for (const [i, corner] of wanted.entries()) expect(Math.hypot(found![i].x - corner.x, found![i].y - corner.y), `corner ${i}`).toBeLessThan(within);
};

describe("finding the page in a photo", () => {
  it("finds a tilted page with text on a darker table", () => {
    const at = projection(page, 100, 100);
    const ink = new Set<number>();
    for (let u = 0; u < 100; u += .15) for (let v = 0; v < 100; v += .1) if (text(u, v)) { const p = at(u, v); ink.add(Math.floor(p.y) * 400 + Math.floor(p.x)); }
    const photo = make(400, 530, (x, y) => (inside(page, x, y) ? (ink.has(y * 400 + x) ? [60, 60, 70] : [228, 226, 220]) : table(x, y)));
    expectNear(findPage(photo), page, 9);
  });

  it("copes with a shadow across the page and a light patch on the table", () => {
    const photo = make(400, 530, (x, y) => {
      if (inside(page, x, y)) { const light = 235 - 60 * y / 530; return [light, light - 2, light - 8]; }
      return x > 360 && y < 40 ? [235, 235, 235] : table(x, y);
    });
    expectNear(findPage(photo), page, 9);
  });

  it("does not guess: a page that fills the photo, an even scene, or a tiny light spot give null", () => {
    expect(findPage(make(300, 400, () => [230, 230, 226]))).toBeNull();
    expect(findPage(make(300, 400, (x, y) => table(x, y)))).toBeNull();
    expect(findPage(make(300, 400, (x, y) => (x > 140 && x < 160 && y > 190 && y < 215 ? [240, 240, 240] : table(x, y))))).toBeNull();
    expect(findPage(make(1, 1, () => [0, 0, 0]))).toBeNull();
  });

  it("always gives corners that can be used, inside the photo", () => {
    const cut: Corners = [{ x: 0, y: 40 }, { x: 300, y: 0 }, { x: 330, y: 480 }, { x: 0, y: 520 }];
    const found = findPage(make(400, 530, (x, y) => (inside(cut, x, y) ? [232, 230, 226] : table(x, y))));
    if (found) for (const { x, y } of found) expect(x >= 0 && x <= 400 && y >= 0 && y <= 530).toBe(true);
  });
});

describe("cleaning a scanned page", () => {
  const shaded = make(400, 300, (x, y) => {
    const light = 240 - 110 * x / 400;
    if (y % 30 < 4 && x > 30 && x < 370) return [light * .25, light * .25, light * .28];
    if (x > 250 && x < 330 && y > 200 && y < 215) return [light * .85, light * .2, light * .2];
    return [light, light - 3, light - 10];
  });
  const at = (data: Uint8ClampedArray, x: number, y: number) => [...data.slice((y * 400 + x) * 4, (y * 400 + x) * 4 + 4)];

  it("clean: paper becomes white everywhere, text stays dark, colours such as a red stamp stay", () => {
    const out = cleanPage(shaded, "clean");
    for (const [x, y] of [[10, 15], [200, 20], [390, 285]]) expect(Math.min(...at(out, x, y))).toBeGreaterThan(243);
    for (const x of [50, 200, 360]) expect(Math.max(...at(out, x, 61).slice(0, 3))).toBeLessThan(110);
    const [r, g, b] = at(out, 290, 206);
    expect(r).toBeGreaterThan(g + 80);
    expect(r).toBeGreaterThan(b + 80);
  });

  it("black and white: only greys, and clearly light or dark", () => {
    const out = cleanPage(shaded, "bw");
    let middle = 0;
    for (let i = 0; i < out.length; i += 4) { expect(out[i] === out[i + 1] && out[i] === out[i + 2]).toBe(true); if (out[i] > 60 && out[i] < 200) middle++; }
    expect(middle / (out.length / 4)).toBeLessThan(.05);
  });

  it("colour leaves the photo as it is, and the input is never changed", () => {
    const before = shaded.data.slice();
    expect(cleanPage(shaded, "colour")).toEqual(shaded.data);
    cleanPage(shaded, "clean"); cleanPage(shaded, "bw");
    expect(shaded.data).toEqual(before);
  });
});
