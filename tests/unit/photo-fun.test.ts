import { describe, it, expect } from "vitest";
import { blurPixels, containBox, socialSizes, wrapText } from "../../apps/web/src/lib/photo-fun";

describe("wrapping words on a picture", () => {
  const measure = (text: string) => [...text].length * 10;
  it("breaks at spaces, keeps typed line breaks, and splits only words that are too long", () => {
    expect(wrapText("one two three", 80, measure)).toEqual(["one two", "three"]);
    expect(wrapText("one\n\ntwo", 80, measure)).toEqual(["one", "", "two"]);
    expect(wrapText("abcdefghijkl", 50, measure)).toEqual(["abcde", "fghij", "kl"]);
    expect(wrapText("  ", 50, measure)).toEqual([]);
  });
  it("never cuts a Hindi letter away from its sign", () => {
    for (const line of wrapText("किताबकिताबकिताब", 30, measure)) expect(line).not.toMatch(/^[\u093e-\u094d\u0902\u0903]/);
    expect(wrapText("किताबकिताब", 30, measure).join("")).toBe("किताबकिताब");
  });
});

describe("fitting a whole photo into a frame", () => {
  it("shows all of it, centred, without stretching", () => {
    expect(containBox({ width: 1000, height: 500 }, { width: 1080, height: 1080 })).toEqual({ x: 0, y: 270, width: 1080, height: 540 });
    expect(containBox({ width: 500, height: 1000 }, { width: 1080, height: 1080 })).toEqual({ x: 270, y: 0, width: 540, height: 1080 });
  });
  it("has the common sizes, each with a name and whole pixels", () => {
    expect(socialSizes.length).toBeGreaterThanOrEqual(6);
    for (const { id, name, width, height } of socialSizes) { expect(id && name).toBeTruthy(); expect([width, height].every((side) => Number.isInteger(side) && side >= 300 && side <= 4096)).toBe(true); }
    expect(new Set(socialSizes.map(({ id }) => id)).size).toBe(socialSizes.length);
    expect(socialSizes.find(({ id }) => id === "square")).toMatchObject({ width: 1080, height: 1080 });
  });
});

describe("blurring", () => {
  const picture = (at: (x: number, y: number) => number[], width = 40, height = 30) => { const data = new Uint8ClampedArray(width * height * 4); for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set(at(x, y), (y * width + x) * 4); return data; };
  it("leaves a flat colour alone and softens an edge without darkening the border", () => {
    const flat = picture(() => [10, 200, 30, 255]); blurPixels(flat, 40, 30, 6);
    expect([...flat.slice(0, 4)]).toEqual([10, 200, 30, 255]);
    const edge = picture((x) => x < 20 ? [0, 0, 0, 255] : [240, 240, 240, 255]); blurPixels(edge, 40, 30, 6);
    const row = Array.from({ length: 40 }, (_, x) => edge[(15 * 40 + x) * 4]);
    expect(row[0]).toBeLessThan(5); expect(row[39]).toBeGreaterThan(235); expect(row[20]).toBeGreaterThan(80); expect(row[20]).toBeLessThan(160);
    for (let x = 1; x < 40; x++) expect(row[x]).toBeGreaterThanOrEqual(row[x - 1]);
  });
  it("does nothing at zero and refuses nonsense", () => {
    const data = picture((x) => [x, x, x, 255]), before = [...data]; blurPixels(data, 40, 30, 0);
    expect([...data]).toEqual(before);
    expect(() => blurPixels(data, 41, 30, 3)).toThrow(); expect(() => blurPixels(data, 40, 30, NaN)).toThrow();
  });
});
