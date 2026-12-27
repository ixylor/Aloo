import { describe, it, expect } from "vitest";
import {
  addTurn, blankSizes, dropPages, insertAfter, movePages, pageLabel, pagesOf, removePages, turnPages, type OrganizePage,
} from "../../apps/web/src/lib/pdf-organize";

const ids = (list: OrganizePage[]) => list.map((page) => page.id);
const set = (...values: number[]) => new Set(values);

describe("Organize PDF pages: page list", () => {
  const five = pagesOf(0, 5, 1);

  it("lists every page of a PDF with its own id", () => {
    expect(ids(five)).toEqual([1, 2, 3, 4, 5]);
    expect(five[2]).toEqual({ id: 3, source: 0, page: 2, turn: 0 });
    expect(ids(pagesOf(1, 2, 10))).toEqual([10, 11]);
  });

  it("moves chosen pages left, right, to the start and to the end", () => {
    expect(ids(movePages(five, set(3), "left"))).toEqual([1, 3, 2, 4, 5]);
    expect(ids(movePages(five, set(3), "right"))).toEqual([1, 2, 4, 3, 5]);
    expect(ids(movePages(five, set(1), "left"))).toEqual([1, 2, 3, 4, 5]);
    expect(ids(movePages(five, set(5), "right"))).toEqual([1, 2, 3, 4, 5]);
    expect(ids(movePages(five, set(2, 4), "left"))).toEqual([2, 1, 4, 3, 5]);
    expect(ids(movePages(five, set(1, 2), "left"))).toEqual([1, 2, 3, 4, 5]);
    expect(ids(movePages(five, set(2, 4), "start"))).toEqual([2, 4, 1, 3, 5]);
    expect(ids(movePages(five, set(4, 2), "end"))).toEqual([1, 3, 5, 2, 4]);
  });

  it("drops dragged pages in front of a page, or at the end", () => {
    expect(ids(dropPages(five, set(5), 1))).toEqual([5, 1, 2, 3, 4]);
    expect(ids(dropPages(five, set(1), undefined))).toEqual([2, 3, 4, 5, 1]);
    expect(ids(dropPages(five, set(1, 2), 5))).toEqual([3, 4, 1, 2, 5]);
    // Dropping in front of one of the dragged pages keeps the block there.
    expect(ids(dropPages(five, set(2, 3), 3))).toEqual([1, 2, 3, 4, 5]);
    expect(ids(dropPages(five, set(4, 5), 5))).toEqual([1, 2, 3, 4, 5]);
  });

  it("deletes and turns chosen pages; turns wrap around", () => {
    expect(ids(removePages(five, set(2, 5)))).toEqual([1, 3, 4]);
    const turned = turnPages(five, set(1, 2), 90);
    expect(turned.map((page) => page.turn)).toEqual([90, 90, 0, 0, 0]);
    expect(turnPages(turned, set(1), -90)[0].turn).toBe(0);
    expect(addTurn(270, 90)).toBe(0);
    expect(addTurn(0, -90)).toBe(270);
    expect(addTurn(90, 180)).toBe(270);
  });

  it("inserts new pages after the last chosen page, or at the end", () => {
    const blank: OrganizePage = { id: 9, blank: "a4", turn: 0 };
    expect(ids(insertAfter(five, set(2, 4), [blank]))).toEqual([1, 2, 3, 4, 9, 5]);
    expect(ids(insertAfter(five, set(), [blank]))).toEqual([1, 2, 3, 4, 5, 9]);
    expect(ids(insertAfter([], set(), pagesOf(1, 2, 20)))).toEqual([20, 21]);
  });

  it("works for thousands of pages", () => {
    const many = pagesOf(0, 5000, 1);
    const started = performance.now();
    const moved = movePages(many, set(4000, 4001), "start");
    expect(ids(moved).slice(0, 3)).toEqual([4000, 4001, 1]);
    expect(ids(dropPages(moved, set(4000), 2)).slice(0, 4)).toEqual([4001, 1, 4000, 2]);
    expect(performance.now() - started).toBeLessThan(500);
  });
});

describe("Organize PDF pages: blank page sizes and labels", () => {
  const sizes: Record<number, { width: number; height: number }> = { 0: { width: 600, height: 400 }, 1: { width: 300, height: 500 } };
  const sizeOf = (source: number, page: number) => sizes[source * 10 + page] ?? { width: 612, height: 792 };

  it("A4 and Letter in points; 'same' copies the page before as it is shown, or the one after", () => {
    const list: OrganizePage[] = [
      { id: 1, blank: "same", turn: 0 },
      { id: 2, source: 0, page: 0, turn: 0 },
      { id: 3, blank: "same", turn: 0 },
      { id: 4, blank: "same", turn: 90 },
      { id: 5, source: 0, page: 1, turn: 90 },
      { id: 6, blank: "same", turn: 0 },
      { id: 7, blank: "a4", turn: 0 },
      { id: 8, blank: "letter", turn: 0 },
    ];
    expect(blankSizes(list, sizeOf)).toEqual([
      { width: 600, height: 400 }, undefined, { width: 600, height: 400 }, { width: 600, height: 400 }, undefined,
      { width: 500, height: 300 }, { width: 595, height: 842 }, { width: 612, height: 792 },
    ]);
    expect(blankSizes([{ id: 1, blank: "same", turn: 0 }], sizeOf)).toEqual([{ width: 595, height: 842 }]);
  });

  it("labels pages by their PDF and number", () => {
    expect(pageLabel({ id: 1, source: 0, page: 2, turn: 0 }, ["a.pdf", "b.pdf"])).toBe("Page 3");
    expect(pageLabel({ id: 1, source: 1, page: 0, turn: 0 }, ["a.pdf", "b.pdf"])).toBe("b.pdf, page 1");
    expect(pageLabel({ id: 1, blank: "a4", turn: 0 }, [])).toBe("Blank page");
  });
});
