import { describe, it, expect } from "vitest";
import { cardSheets, cardSize } from "../../apps/web/src/lib/card-sheet";
import { mmToPixels, papers } from "../../apps/web/src/lib/photo-sheet";

type Cards = Parameters<typeof cardSheets>[0];
const both = (copies = 1) => ({ back: true, copies });
const lay = (cards: Cards, paper: keyof typeof papers, mode: "beside" | "twoSided") => cardSheets(cards, papers[paper], { mode, gap: 4, margin: 5 });

describe("ID card sheets", () => {
  it("uses the true card size", () => {
    expect(cardSize).toEqual({ width: 85.6, height: 54 });
    expect([mmToPixels(cardSize.width), mmToPixels(cardSize.height)]).toEqual([1011, 638]);
  });

  it("A4: front and back sit side by side, five cards on a page", () => {
    const { pages, paper } = lay([both(5)], "a4", "beside");
    expect(paper).toEqual(papers.a4);
    expect(pages).toHaveLength(1);
    expect(pages[0]).toHaveLength(10);
    for (let i = 0; i < 10; i += 2) {
      const [front, back] = pages[0].slice(i, i + 2);
      expect([front.side, back.side]).toEqual(["front", "back"]);
      expect(back.y).toBe(front.y);
      expect(back.x - front.x).toBeCloseTo(85.6 + 4, 6);
    }
    expect(lay([both(6)], "a4", "beside").pages).toHaveLength(2);
  });

  it("4x6: the back goes under the front", () => {
    const { pages, paper } = lay([both()], "4x6", "beside");
    expect(paper).toEqual(papers["4x6"]);
    const [front, back] = pages[0];
    expect(back.x).toBe(front.x);
    expect(back.y - front.y).toBeCloseTo(58, 6);
  });

  it("a card is never split over two pages, and one without a back leaves its place empty", () => {
    const { pages } = lay([{ back: false, copies: 1 }, both(5)], "a4", "beside");
    expect(pages.map((page) => page.length)).toEqual([9, 2]);
    expect(pages[0][0]).toMatchObject({ card: 0, side: "front" });
    expect(pages[0][1]).toMatchObject({ card: 1, side: "front" });
    expect(pages[0][1].y).toBeGreaterThan(pages[0][0].y);
  });

  it("two-sided: after turning the paper over its long edge, each back is behind its front", () => {
    for (const paper of ["a4", "4x6"] as const) {
      const { pages, paper: used } = lay([both(3), both(2)], paper, "twoSided");
      expect(pages.length % 2).toBe(0);
      for (let i = 0; i < pages.length; i += 2) {
        const fronts = pages[i], backs = pages[i + 1];
        expect(backs).toHaveLength(fronts.length);
        for (const [n, front] of fronts.entries()) {
          expect(front.side).toBe("front");
          expect(backs[n]).toMatchObject({ card: front.card, side: "back" });
          expect(backs[n].x).toBeCloseTo(used.width - front.x - cardSize.width, 6);
          expect(backs[n].y).toBeCloseTo(front.y, 6);
        }
      }
    }
    expect(lay([both(10)], "a4", "twoSided").pages).toHaveLength(2);
    expect(lay([both(11)], "a4", "twoSided").pages).toHaveLength(4);
    // No backs at all: no blank second page.
    expect(lay([{ back: false, copies: 2 }], "a4", "twoSided").pages).toHaveLength(1);
  });

  it("keeps every card on the paper, and copes with nothing to print or paper that is too small", () => {
    for (const paper of ["a4", "4x6", "5x7"] as const) for (const mode of ["beside", "twoSided"] as const) {
      const { pages, paper: used } = lay([both(4), { back: false, copies: 3 }], paper, mode);
      for (const { x, y } of pages.flat()) {
        expect(x).toBeGreaterThanOrEqual(5 - 1e-9);
        expect(y).toBeGreaterThanOrEqual(5 - 1e-9);
        expect(x + 85.6).toBeLessThanOrEqual(used.width - 5 + 1e-9);
        expect(y + 54).toBeLessThanOrEqual(used.height - 5 + 1e-9);
      }
    }
    expect(lay([], "a4", "beside").pages).toEqual([]);
    expect(cardSheets([both()], { width: 60, height: 60 }, { mode: "beside", gap: 4, margin: 5 }).pages).toEqual([]);
  });
});
