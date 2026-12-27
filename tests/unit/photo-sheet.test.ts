import { describe, it, expect } from "vitest";
import { fillSheets, mmToPixels, papers, photoSizes, sheetLayout } from "../../apps/web/src/lib/photo-sheet";

const passport = { width: 35, height: 45 };
const photo4x6 = { width: 101.6, height: 152.4 };
const a4 = { width: 210, height: 297 };

describe("photo sheet sizes", () => {
  it("prints true sizes at 300 dots per inch", () => {
    expect([mmToPixels(35), mmToPixels(45)]).toEqual([413, 531]);
    expect([mmToPixels(101.6), mmToPixels(152.4)]).toEqual([1200, 1800]);
    expect([mmToPixels(210), mmToPixels(297)]).toEqual([2480, 3508]);
    expect(papers["4x6"]).toEqual(photo4x6);
    expect(papers.a4).toEqual(a4);
    expect(photoSizes.passport).toMatchObject(passport);
    expect(photoSizes["2x2"]).toMatchObject({ width: 50.8, height: 50.8 });
  });
});

describe("fitting photos on paper", () => {
  it("gets 8 passport photos on 4x6 paper by turning the paper, and 30 on A4", () => {
    const small = sheetLayout(photo4x6, passport, { gap: 2, margin: 3 });
    expect(small).toMatchObject({ columns: 4, rows: 2, paper: { width: 152.4, height: 101.6 } });
    expect(small.places).toHaveLength(8);
    const large = sheetLayout(a4, passport, { gap: 2, margin: 5 });
    expect(large).toMatchObject({ columns: 5, rows: 6, paper: a4 });
    expect(large.places).toHaveLength(30);
    // The most that really fit on A4, edge to edge: 42 would need paper 315 mm tall.
    expect(sheetLayout(a4, passport, { gap: 0, margin: 0 }).places).toHaveLength(36);
  });

  it("keeps every photo on the paper, clear of the margin, apart, and centred", () => {
    for (const paper of [photo4x6, a4, { width: 127, height: 178 }]) for (const size of [passport, { width: 50.8, height: 50.8 }, { width: 20, height: 25 }]) {
      for (const [gap, margin] of [[0, 0], [2, 3], [5, 10]]) {
        const { places, paper: used, columns, rows } = sheetLayout(paper, size, { gap, margin });
        expect(places).toHaveLength(columns * rows);
        for (const { x, y } of places) {
          expect(x).toBeGreaterThanOrEqual(margin - 1e-9);
          expect(y).toBeGreaterThanOrEqual(margin - 1e-9);
          expect(x + size.width).toBeLessThanOrEqual(used.width - margin + 1e-9);
          expect(y + size.height).toBeLessThanOrEqual(used.height - margin + 1e-9);
        }
        for (const [i, a] of places.entries()) for (const b of places.slice(i + 1)) {
          const apart = Math.max(Math.abs(a.x - b.x) - size.width, Math.abs(a.y - b.y) - size.height);
          expect(apart).toBeGreaterThanOrEqual(gap - 1e-9);
        }
        if (places.length) {
          const last = places.at(-1)!;
          expect(places[0].x).toBeCloseTo(used.width - last.x - size.width, 6);
          expect(places[0].y).toBeCloseTo(used.height - last.y - size.height, 6);
        }
      }
    }
  });

  it("says so when nothing fits, and refuses sizes that make no sense", () => {
    expect(sheetLayout(photo4x6, { width: 200, height: 200 }, { gap: 2, margin: 3 }).places).toEqual([]);
    for (const bad of [0, -1, NaN, Infinity]) expect(() => sheetLayout(a4, { width: bad, height: 45 }, { gap: 2, margin: 5 })).toThrow();
  });
});

describe("sharing sheets between people", () => {
  it("fills in order, together, onto as many sheets as needed", () => {
    expect(fillSheets([4, 4], 8)).toEqual([[0, 0, 0, 0, 1, 1, 1, 1]]);
    expect(fillSheets([6, 5], 8)).toEqual([[0, 0, 0, 0, 0, 0, 1, 1], [1, 1, 1]]);
    expect(fillSheets([0, 2], 8)).toEqual([[1, 1]]);
    expect(fillSheets([], 8)).toEqual([]);
    expect(fillSheets([3], 0)).toEqual([]);
  });
});
