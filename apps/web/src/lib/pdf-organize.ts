/** Pure helpers for Organize PDF pages: the page list, moving and turning pages, blank page sizes. */

export type QuarterTurn = 0 | 90 | 180 | 270;
/** A4 or US Letter, or the size of the page before it (or after it, at the start). */
export type BlankSize = "a4" | "letter" | "same";

/** A page of one of the chosen PDFs (`source` counts from 0, `page` from 0), or a blank page. */
export type OrganizePage =
  | { id: number; source: number; page: number; turn: QuarterTurn }
  | { id: number; blank: BlankSize; turn: QuarterTurn };

/** Blank page sizes in points (1/72 inch), portrait. */
export const blankPoints = { a4: [595, 842], letter: [612, 792] } as const;

/** Most pages the saved PDF can have (ALLOO_PDFEDIT_MAX_PAGES). */
export const maxOrganizePages = 100000;

export const isBlank = (page: OrganizePage): page is Extract<OrganizePage, { blank: BlankSize }> => "blank" in page;

/** Every page of a PDF with `count` pages, numbered from `firstId`. */
export function pagesOf(source: number, count: number, firstId: number): OrganizePage[] {
  return Array.from({ length: count }, (_, page) => ({ id: firstId + page, source, page, turn: 0 as QuarterTurn }));
}

/** Turns by `by` degrees clockwise (negative for anticlockwise). */
export function addTurn(turn: QuarterTurn, by: number): QuarterTurn {
  return ((((turn + by) % 360) + 360) % 360) as QuarterTurn;
}

/** Turns the chosen pages. */
export function turnPages(list: readonly OrganizePage[], ids: ReadonlySet<number>, by: number): OrganizePage[] {
  return list.map((page) => (ids.has(page.id) ? { ...page, turn: addTurn(page.turn, by) } : page));
}

export function removePages(list: readonly OrganizePage[], ids: ReadonlySet<number>): OrganizePage[] {
  return list.filter((page) => !ids.has(page.id));
}

/** Moves the chosen pages: one place left or right (each, keeping their order), or to the start or end. */
export function movePages(list: readonly OrganizePage[], ids: ReadonlySet<number>,
  where: "left" | "right" | "start" | "end"): OrganizePage[] {
  if (where === "start" || where === "end") {
    const chosen = list.filter((page) => ids.has(page.id));
    const rest = list.filter((page) => !ids.has(page.id));
    return where === "start" ? [...chosen, ...rest] : [...rest, ...chosen];
  }
  const out = [...list];
  if (where === "left") {
    for (let index = 1; index < out.length; index++) {
      if (ids.has(out[index].id) && !ids.has(out[index - 1].id)) [out[index - 1], out[index]] = [out[index], out[index - 1]];
    }
  } else {
    for (let index = out.length - 2; index >= 0; index--) {
      if (ids.has(out[index].id) && !ids.has(out[index + 1].id)) [out[index], out[index + 1]] = [out[index + 1], out[index]];
    }
  }
  return out;
}

/**
 * Moves the chosen pages so they sit together, in their order, where `before` is now (the page
 * they go in front of), or at the end when `before` is undefined or is one of them at the end.
 */
export function dropPages(list: readonly OrganizePage[], ids: ReadonlySet<number>, before: number | undefined): OrganizePage[] {
  const chosen = list.filter((page) => ids.has(page.id));
  const rest = list.filter((page) => !ids.has(page.id));
  let at = rest.length;
  if (before !== undefined) {
    // Dropping in front of a chosen page: go in front of the next page that is not chosen.
    const start = list.findIndex((page) => page.id === before);
    const next = start < 0 ? undefined : list.slice(start).find((page) => !ids.has(page.id));
    if (next) at = rest.indexOf(next);
  }
  return [...rest.slice(0, at), ...chosen, ...rest.slice(at)];
}

/** Puts `pages` after the last chosen page, or at the end when none is chosen. */
export function insertAfter(list: readonly OrganizePage[], ids: ReadonlySet<number>, pages: OrganizePage[]): OrganizePage[] {
  let at = list.length;
  for (let index = list.length - 1; index >= 0; index--) {
    if (ids.has(list[index].id)) {
      at = index + 1;
      break;
    }
  }
  return [...list.slice(0, at), ...pages, ...list.slice(at)];
}

export interface PointSize { width: number; height: number }

/** The size shown after turning by `turn`. */
export const turned = (size: PointSize, turn: QuarterTurn): PointSize =>
  turn === 90 || turn === 270 ? { width: size.height, height: size.width } : size;

/**
 * The size in points of each blank page (in list order, other pages undefined). "same" takes
 * the page before it as it is shown, or the first page after it when none is before; A4 when
 * there are only blank pages. `sizeOf` gives a page's shown size before its own turn here.
 */
export function blankSizes(list: readonly OrganizePage[], sizeOf: (source: number, page: number) => PointSize) {
  const sizes: (PointSize | undefined)[] = [];
  const shown = (page: OrganizePage) => (isBlank(page) ? undefined : turned(sizeOf(page.source, page.page), page.turn));
  for (const [index, page] of list.entries()) {
    if (!isBlank(page)) {
      sizes.push(undefined);
      continue;
    }
    let size: PointSize | undefined;
    if (page.blank === "same") {
      // A blank page before this one already has its size.
      for (let back = index - 1; back >= 0 && !size; back--) size = isBlank(list[back]) ? sizes[back] : shown(list[back]);
      for (let ahead = index + 1; ahead < list.length && !size; ahead++) size = shown(list[ahead]);
    }
    const [width, height] = blankPoints[page.blank === "letter" ? "letter" : "a4"];
    sizes.push(size ?? { width, height });
  }
  return sizes;
}

/** "Page 3", or "report.pdf, page 3" for pages added from another PDF. */
export function pageLabel(page: OrganizePage, names: readonly string[]) {
  if (isBlank(page)) return "Blank page";
  return page.source === 0 ? `Page ${page.page + 1}` : `${names[page.source] ?? "PDF"}, page ${page.page + 1}`;
}
