/** Pure helpers for the PDF page tools: page ranges, split plans, turns and file names. Pages count from 1. */

/** Most PDFs Merge PDFs takes at once. */
export const maxMergeFiles = 50;
/** Most bytes one task reads: every PDF is held in memory while it is worked on. */
export const maxPdfTotalBytes = 1024 ** 3;
/** Most files Split PDF makes in one go. */
export const maxParts = 1000;

export type Ranges = { groups: number[][] } | { problem: string };

/**
 * Reads page ranges like "1-3, 5, 8-" for a PDF of `total` pages. Each comma-separated part
 * is one group: "8-" runs to the last page, "-3" starts at the first, and "5-3" counts down.
 */
export function parseRanges(text: string, total: number): Ranges {
  const parts = text.split(/[,;]/).map((part) => part.trim()).filter(Boolean);
  if (!parts.length) return { problem: "Type the pages you want, like 1-3, 5, 8-." };
  const groups: number[][] = [];
  for (const part of parts) {
    const match = /^(\d*)\s*(?:(-|–|to)\s*(\d*))?$/i.exec(part);
    if (!match || (!match[1] && !match[3])) {
      return { problem: `“${part}” is not a page or a range like 2-5.` };
    }
    const first = match[1] ? Number(match[1]) : 1;
    const last = match[2] ? (match[3] ? Number(match[3]) : total) : first;
    for (const page of [first, last]) {
      if (page < 1) return { problem: "Pages start at 1." };
      if (page > total) {
        return { problem: `Page ${page} is past the end: this PDF has ${total} ${total === 1 ? "page" : "pages"}.` };
      }
    }
    const step = first <= last ? 1 : -1;
    const group: number[] = [];
    for (let page = first; page !== last + step; page += step) group.push(page);
    groups.push(group);
  }
  return { groups };
}

/** Every page on its own. */
export function everyPage(total: number) {
  return Array.from({ length: total }, (_, index) => [index + 1]);
}

/** Groups of `size` pages; the last holds what is left. */
export function everyN(total: number, size: number) {
  const groups: number[][] = [];
  for (let start = 1; start <= total; start += size) {
    groups.push(Array.from({ length: Math.min(size, total - start + 1) }, (_, index) => start + index));
  }
  return groups;
}

/** The pages named, each once, in page order. */
export function keepPages(groups: number[][]) {
  return [...new Set(groups.flat())].sort((a, b) => a - b);
}

/** Every page not named, in page order. */
export function removePages(groups: number[][], total: number) {
  const gone = new Set(groups.flat());
  return Array.from({ length: total }, (_, index) => index + 1).filter((page) => !gone.has(page));
}

/** "report.pdf" → "report". */
export function baseName(name: string) {
  return name.replace(/\.pdf$/i, "") || "document";
}

/** "report-page-5.pdf", "report-pages-1-3.pdf", or "report-pages-1,3,5.pdf" for scattered pages. */
export function partName(name: string, pages: number[]) {
  const base = baseName(name);
  if (pages.length === 1) return `${base}-page-${pages[0]}.pdf`;
  const run = pages.every((page, index) => index === 0 || page === pages[index - 1] + 1);
  if (run) return `${base}-pages-${pages[0]}-${pages[pages.length - 1]}.pdf`;
  const listed = pages.length <= 6 ? pages.join(",") : `${pages[0]}-and-${pages.length - 1}-more`;
  return `${base}-pages-${listed}.pdf`;
}

/** Name for one file made from a list of pages of `name`. */
export function editedName(name: string, suffix: string) {
  return `${baseName(name)}-${suffix}.pdf`;
}

/** The merged file is named after the first PDF. */
export function mergedName(names: string[]) {
  return names.length ? editedName(names[0], "merged") : "merged.pdf";
}

/** "3 pages", "1 page". */
export function pageCount(count: number) {
  return `${count} ${count === 1 ? "page" : "pages"}`;
}

export type TurnChoice = 90 | 180 | 270;

/** How far each page turns (clockwise), for `total` pages; pages not chosen stay as they are. */
export function turns(total: number, turn: TurnChoice, pages: number[] | "all"): (0 | TurnChoice)[] {
  const chosen = pages === "all" ? null : new Set(pages);
  return Array.from({ length: total }, (_, index) => (!chosen || chosen.has(index + 1) ? turn : 0));
}
