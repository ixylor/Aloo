import { describe, it, expect } from "vitest";
import { photoPages } from "../../apps/web/src/lib/print-photos";
import { papers } from "../../apps/web/src/lib/print-sheet";

type Options = Parameters<typeof photoPages>[2];
const wide = { width: 1500, height: 1000 }, tall = { width: 1000, height: 1500 };
const lay = (photos: { width: number; height: number; copies?: number }[], options: Partial<Options> = {}, paper = papers.a4) =>
  photoPages(photos.map((photo) => ({ copies: 1, ...photo })), paper, { layout: 1, fit: "whole", gap: 4, margin: 5, ...options });
const layouts = [1, 2, 4, 6, 9] as const;

describe("printing photos, several to a page", () => {
  it("puts the asked number on each page and starts a new page when full", () => {
    for (const layout of layouts) {
      const { pages } = lay([{ ...wide, copies: layout + 1 }], { layout });
      expect(pages.map((page) => page.length)).toEqual([layout, 1]);
    }
    expect(lay([]).pages).toEqual([]);
  });

  it("whole: shows all of the photo, true to its shape; fill: covers the place by cutting the edges", () => {
    for (const layout of layouts) for (const photo of [wide, tall, { width: 3000, height: 500 }]) {
      const [whole] = lay([photo], { layout }).pages[0];
      expect(whole.crop).toEqual({ x: 0, y: 0, ...photo });
      const sideways = whole.turned ? { width: photo.height, height: photo.width } : photo;
      expect(whole.width / whole.height).toBeCloseTo(sideways.width / sideways.height, 6);
      const [fill] = lay([photo], { layout, fit: "fill" }).pages[0];
      const shown = fill.turned ? { width: fill.crop.height, height: fill.crop.width } : fill.crop;
      expect(fill.width / fill.height).toBeCloseTo(shown.width / shown.height, 6);
      expect(fill.crop.width === photo.width || fill.crop.height === photo.height).toBe(true);
      expect(fill.width * fill.height).toBeGreaterThanOrEqual(whole.width * whole.height - 1e-6);
    }
  });

  it("turns a photo when that makes it bigger on the paper", () => {
    expect(lay([wide], { layout: 1 }).pages[0][0].turned).toBe(true);
    expect(lay([tall], { layout: 1 }).pages[0][0].turned).toBe(false);
    expect(lay([wide], { layout: 2 }).pages[0][0].turned).toBe(false);
  });

  it("stays on the paper, clear of the margin, and photos never touch", () => {
    for (const paper of [papers.a4, papers["4x6"], papers["5x7"]]) for (const layout of layouts) for (const fit of ["whole", "fill"] as const) {
      const { pages } = lay([wide, tall, wide, tall, wide, tall, wide, tall, wide], { layout, fit }, paper);
      for (const page of pages) {
        for (const { x, y, width, height } of page) {
          expect(Math.min(x, y)).toBeGreaterThanOrEqual(5 - 1e-9);
          expect(x + width).toBeLessThanOrEqual(paper.width - 5 + 1e-9);
          expect(y + height).toBeLessThanOrEqual(paper.height - 5 + 1e-9);
        }
        for (const [i, a] of page.entries()) for (const b of page.slice(i + 1)) {
          expect(Math.max(Math.abs(a.x + a.width / 2 - b.x - b.width / 2) - (a.width + b.width) / 2, Math.abs(a.y + a.height / 2 - b.y - b.height / 2) - (a.height + b.height) / 2)).toBeGreaterThanOrEqual(4 - 1e-6);
        }
      }
    }
  });

  it("exact size: as many as fit at that size, in millimetres, whatever the layout number", () => {
    const { pages } = lay([{ ...tall, copies: 5 }], { layout: "size", size: { width: 101.6, height: 152.4 }, fit: "fill" });
    // Two 4 x 6 inch photos fit on A4 when turned sideways.
    expect(pages.map((page) => page.length)).toEqual([2, 2, 1]);
    for (const { width, height } of pages.flat()) expect([Math.min(width, height), Math.max(width, height)].map((mm) => Math.round(mm * 10) / 10)).toEqual([101.6, 152.4]);
    expect(lay([tall], { layout: "size", size: { width: 500, height: 500 } }).pages).toEqual([]);
  });

  it("refuses sizes that make no sense", () => {
    expect(() => lay([{ width: 0, height: 10 }])).toThrow();
    expect(() => lay([wide], { gap: -1 })).toThrow();
    expect(() => lay([wide], { layout: "size", size: { width: NaN, height: 5 } })).toThrow();
  });
});
