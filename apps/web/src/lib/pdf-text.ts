/** PDF to text: paragraphs from the lines of a page, and the text to save (plain or Markdown). */

/** A line of a page and the box around it, in points from the page's bottom left corner. */
export interface LineBox { text: string; left: number; top: number; right: number; bottom: number }

/** One page's lines, and for each line whether it starts a paragraph. Pages count from 1. */
export interface PageText { page: number; lines: string[]; starts: boolean[] }

export type TextFormat = "plain" | "markdown";

export const textFormats: Record<TextFormat, { extension: string; type: string }> = {
  plain: { extension: "txt", type: "text/plain" },
  markdown: { extension: "md", type: "text/markdown" },
};

/** Lines that begin a list item: bullets, "1." or "(a)" style numbers. */
const listItem = /^(?:[•●▪◦■□➢➤►\-*–]\s|\(?(?:\d{1,3}|[a-zA-Z]|[ivxIVX]{1,5})[.)]\s)/;

/** The value `share` of the way up the sorted values (0.5 gives the median). */
function quantile(values: number[], share: number) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) * share)];
}

/**
 * Works out where paragraphs start from the space between lines: a gap clearly wider than the
 * usual one, a jump back up the page (a new column), a blank line or a list item starts one.
 */
export function pageParagraphs(page: number, boxes: LineBox[]): PageText {
  const lines: string[] = [];
  const starts: boolean[] = [];
  const kept: LineBox[] = [];
  let blank = true;
  for (const box of boxes) {
    const text = box.text.replace(/\s+$/, "");
    if (!text.trim()) {
      blank = true;
      continue;
    }
    kept.push(box);
    lines.push(text);
    starts.push(blank);
    blank = false;
  }
  const measured = (box: LineBox) => box.top > box.bottom;
  const heights: number[] = [];
  const gaps: number[] = [];
  for (let i = 0; i < kept.length; i++) {
    if (!measured(kept[i])) continue;
    heights.push(kept[i].top - kept[i].bottom);
    if (i && measured(kept[i - 1]) && kept[i].top <= kept[i - 1].top) gaps.push(kept[i - 1].bottom - kept[i].top);
  }
  const height = quantile(heights, 0.5);
  // The usual space between lines inside a paragraph: the tighter gaps (headings and paragraph
  // breaks add wider ones).
  const usual = Math.max(0, quantile(gaps, 0.25));
  for (let i = 1; i < kept.length; i++) {
    if (listItem.test(lines[i].trimStart())) starts[i] = true;
    const [before, box] = [kept[i - 1], kept[i]];
    if (!measured(before) || !measured(box)) continue;
    if (box.top > before.top + height) starts[i] = true;
    else if (before.bottom - box.top > usual + Math.max(height * 0.5, 2)) starts[i] = true;
  }
  return { page, lines, starts };
}

/** Joins the lines of one paragraph, mending words split with a hyphen at the end of a line. */
export function joinLines(lines: string[]) {
  let text = "";
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (!text) text = line;
    else if (/\p{L}-$/u.test(text) && /^\p{Ll}/u.test(line)) text = text.slice(0, -1) + line;
    else text += " " + line;
  }
  return text;
}

/** The marker put before each page in Markdown. */
export const pageMark = (page: number) => `--- Page ${page} ---`;

/** One page as text: its lines as they are, or as Markdown paragraphs. */
export function formatPage(page: PageText, format: TextFormat) {
  if (format === "plain") return page.lines.join("\n");
  const paragraphs: string[] = [];
  let current: string[] = [];
  page.lines.forEach((line, index) => {
    if (page.starts[index] && current.length) {
      paragraphs.push(joinLines(current));
      current = [];
    }
    current.push(line);
  });
  if (current.length) paragraphs.push(joinLines(current));
  return [pageMark(page.page), ...paragraphs].join("\n\n");
}

/** All pages as one text. Plain text puts a blank line between pages. */
export function formatPages(pages: PageText[], format: TextFormat) {
  const parts = pages.map((page) => formatPage(page, format)).filter((part) => part);
  return parts.length ? parts.join("\n\n") + "\n" : "";
}

/** What to say about a page with no words. */
export const noTextMessage = (page: number) => `Page ${page} has no text (it may be a scan). Use OCR PDF to read it.`;

/** "report.pdf" → "report.txt" or "report.md". */
export function textFileName(pdfName: string, format: TextFormat) {
  const base = pdfName.replace(/\.pdf$/i, "").replace(/[\\/:*?"<>|]+/g, "-").trim() || "pdf-text";
  return `${base}.${textFormats[format].extension}`;
}

/** Most characters one PDF to text job reads (about 40 MB of text in the browser's memory). */
export const maxCharacters = 20_000_000;
