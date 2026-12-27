/** Front and back scans: putting a pile of fronts and a pile of backs back in page order. */

/** One page of the result: `side` 0 is the fronts PDF, 1 the backs PDF; `page` counts from 0. */
export interface ScanPage { side: 0 | 1; page: number }

/**
 * Front 1, back 1, front 2, back 2… When `reversed` (a turned-over pile scanned as it lay), the
 * backs PDF holds the last back first. Returns a plain problem when the page counts differ.
 */
export function interleave(fronts: number, backs: number, reversed: boolean): ScanPage[] | { problem: string } {
  if (fronts < 1 || backs < 1) return { problem: "Both PDFs need at least one page." };
  if (fronts !== backs) {
    return {
      problem: `The fronts PDF has ${fronts} ${fronts === 1 ? "page" : "pages"} and the backs PDF has ${backs}. ` +
        "They need the same number of pages, one back for each front.",
    };
  }
  return Array.from({ length: fronts }, (_, index) => [
    { side: 0 as const, page: index },
    { side: 1 as const, page: reversed ? backs - 1 - index : index },
  ]).flat();
}

/** "notes.pdf" → "notes-front-and-back.pdf". */
export const scansName = (frontsName: string) => `${frontsName.replace(/\.pdf$/i, "") || "scan"}-front-and-back.pdf`;
