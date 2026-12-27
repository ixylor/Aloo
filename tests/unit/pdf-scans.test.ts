import { describe, it, expect } from "vitest";
import { interleave, scansName } from "../../apps/web/src/lib/pdf-scans";

const order = (fronts: number, backs: number, reversed: boolean) => {
  const result = interleave(fronts, backs, reversed);
  return Array.isArray(result) ? result.map(({ side, page }) => `${side ? "B" : "F"}${page + 1}`) : result.problem;
};

describe("Merge PDFs: front and back scans", () => {
  it("puts fronts and backs in page order: F1, B1, F2, B2…", () => {
    expect(order(3, 3, false)).toEqual(["F1", "B1", "F2", "B2", "F3", "B3"]);
  });

  it("takes backs from the end when the turned-over pile was scanned in reverse", () => {
    expect(order(3, 3, true)).toEqual(["F1", "B3", "F2", "B2", "F3", "B1"]);
    expect(order(1, 1, true)).toEqual(["F1", "B1"]);
  });

  it("says plainly when the page counts differ or a PDF is empty", () => {
    expect(order(5, 4, true)).toBe("The fronts PDF has 5 pages and the backs PDF has 4. They need the same number of pages, one back for each front.");
    expect(order(1, 2, false)).toMatch(/^The fronts PDF has 1 page and/);
    expect(order(0, 0, false)).toBe("Both PDFs need at least one page.");
  });

  it("names the result after the fronts PDF", () => {
    expect(scansName("notes.PDF")).toBe("notes-front-and-back.pdf");
    expect(scansName(".pdf")).toBe("scan-front-and-back.pdf");
  });
});
