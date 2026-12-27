/**
 * PDF to Word, Excel and PowerPoint: works out a page's rows, paragraphs, headings and tables from
 * the boxes of its words, and reads numbers (including Indian digit grouping such as 1,23,456.78
 * and ₹ amounts) so a spreadsheet can keep them as numbers. Boxes are in points from the top left
 * corner of the page as shown.
 */
import type { DocBlock, Picture, Sheet, SheetCell } from "./ooxml";

/** A word on the page: its box, a measure of its font size (the height of its letters) and bold. */
export interface Word { text: string; left: number; top: number; right: number; bottom: number; size: number; bold: boolean }

/** A picture on the page. */
export interface Box { left: number; top: number; right: number; bottom: number }

/** Words on one level of the page, split where they are far apart (into "pieces", such as table cells). */
export interface Row extends Box { pieces: Word[][]; size: number; bold: boolean }

/** A paragraph's pieces outside a table (such as "Name: …   Date: …") are joined with tabs. */
export type Block =
  | { kind: "paragraph"; top: number; text: string; size: number; bold: boolean; heading: 0 | 1 | 2; lines: number }
  /** Rows of cells, and the columns' left and right edges. */
  | { kind: "table"; top: number; rows: string[][]; columns: [number, number][]; boldFirstRow: boolean }
  | { kind: "picture"; top: number; box: Box; index: number };

export interface PageLayout { blocks: Block[]; bodySize: number; rows: Row[] }

/** Pictures smaller than this on either side (lines, dots) are left out. */
export const tinyPicture = 12;
/** A picture covering this share of a page that has text is a background, left out. */
const backgroundShare = 0.85;

const median = (values: number[]) => {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) / 2)];
};

/** Joins words into text: a space between words, a word split with a hyphen at a line end mended. */
export function joinWords(words: readonly string[]) {
  let text = "";
  for (const raw of words) {
    const word = raw.trim();
    if (!word) continue;
    if (!text) text = word;
    else if (/\p{L}-$/u.test(text) && /^\p{Ll}/u.test(word)) text = text.slice(0, -1) + word;
    else text += " " + word;
  }
  return text;
}

const pieceText = (piece: readonly Word[]) => joinWords(piece.map((word) => word.text));

/**
 * Groups words into rows by their height on the page (in any drawing order), sorts each row left
 * to right, and splits it into pieces where the space between two words is wider than about a
 * letter's height (an ordinary space is a quarter of that).
 */
export function pageRows(words: readonly Word[]): Row[] {
  const kept = words.filter((word) => word.text.trim() && word.bottom > word.top && word.right >= word.left);
  kept.sort((a, b) => a.top - b.top || a.left - b.left);
  const rows: { words: Word[]; top: number; bottom: number }[] = [];
  for (const word of kept) {
    const middle = (word.top + word.bottom) / 2;
    // The rows are in order down the page, so only the last few can hold this word.
    let home: (typeof rows)[number] | undefined;
    for (let index = rows.length - 1; index >= 0 && index >= rows.length - 3; index--) {
      const row = rows[index];
      const overlap = Math.min(row.bottom, word.bottom) - Math.max(row.top, word.top);
      const shorter = Math.min(row.bottom - row.top, word.bottom - word.top);
      if (middle >= row.top && middle <= row.bottom && overlap >= shorter * 0.5) {
        home = row;
        break;
      }
    }
    if (home) {
      home.words.push(word);
      home.top = Math.min(home.top, word.top);
      home.bottom = Math.max(home.bottom, word.bottom);
    } else rows.push({ words: [word], top: word.top, bottom: word.bottom });
  }
  return rows.map(({ words: list }) => {
    list.sort((a, b) => a.left - b.left);
    const size = median(list.map((word) => word.size || word.bottom - word.top));
    const pieces: Word[][] = [];
    let piece: Word[] = [];
    let right = -Infinity;
    for (const word of list) {
      const height = Math.max(size, word.size || 0, 1);
      if (piece.length && word.left - right > height * 1.2) {
        pieces.push(piece);
        piece = [];
      }
      piece.push(word);
      right = Math.max(right, word.right);
    }
    if (piece.length) pieces.push(piece);
    const letters = list.reduce((sum, word) => sum + word.text.length, 0);
    const boldLetters = list.reduce((sum, word) => sum + (word.bold ? word.text.length : 0), 0);
    return {
      pieces, size, bold: boldLetters * 2 > letters,
      left: Math.min(...list.map((word) => word.left)), right: Math.max(...list.map((word) => word.right)),
      top: Math.min(...list.map((word) => word.top)), bottom: Math.max(...list.map((word) => word.bottom)),
    };
  });
}

const pieceBox = (piece: readonly Word[]) => ({
  left: Math.min(...piece.map((word) => word.left)), right: Math.max(...piece.map((word) => word.right)),
});

/**
 * Finds tables: two or more rows in a row, each of two or more pieces, close together. Their
 * columns are the spans across the page that the pieces cover (overlapping spans join into one).
 * Returns the tables as [first row, last row] index pairs with their columns.
 */
export function findTables(rows: readonly Row[]): { first: number; last: number; columns: [number, number][] }[] {
  const tables: { first: number; last: number; columns: [number, number][] }[] = [];
  let start = -1;
  const close = (end: number) => {
    if (start >= 0 && end - start >= 1) {
      const spans = rows.slice(start, end + 1).flatMap((row) => row.pieces.map(pieceBox)).sort((a, b) => a.left - b.left);
      const columns: [number, number][] = [];
      for (const span of spans) {
        const last = columns[columns.length - 1];
        if (last && span.left <= last[1] + 1) last[1] = Math.max(last[1], span.right);
        else columns.push([span.left, span.right]);
      }
      if (columns.length >= 2) tables.push({ first: start, last: end, columns });
    }
    start = -1;
  };
  rows.forEach((row, index) => {
    const candidate = row.pieces.length >= 2;
    if (!candidate) {
      close(index - 1);
      return;
    }
    if (start >= 0) {
      const before = rows[index - 1];
      const height = Math.max(before.bottom - before.top, row.bottom - row.top, 1);
      if (row.top - before.bottom > height * 2.5) close(index - 1);
    }
    if (start < 0) start = index;
  });
  close(rows.length - 1);
  return tables;
}

/** The column (from 0) a piece belongs in: the one it overlaps most. */
function columnOf(columns: readonly [number, number][], left: number, right: number) {
  let best = 0, bestOverlap = -Infinity;
  columns.forEach(([start, end], index) => {
    const overlap = Math.min(end, right) - Math.max(start, left);
    if (overlap > bestOverlap) {
      best = index;
      bestOverlap = overlap;
    }
  });
  return best;
}

/** Lines that begin a list item: bullets, "1." or "(a)" style numbers. */
const listItem = /^(?:[•●▪◦■□➢➤►\-*–]\s|\(?(?:\d{1,3}|[a-zA-Z]|[ivxIVX]{1,5})[.)]\s)/;
/** Sentence ends (with the Devanagari full stop). */
const sentenceEnd = /[.!?:;।॥]["')\]]?$/;

/**
 * Lays a page out as paragraphs (with headings by size), tables and pictures, in reading order
 * from the top of the page down. `pageWidth`/`pageHeight` are used to leave out a background
 * picture that covers the page under its text.
 */
export function layoutPage(words: readonly Word[], pictures: readonly Box[], pageWidth: number, pageHeight: number): PageLayout {
  const rows = pageRows(words);
  const sized = rows.flatMap((row) => row.pieces.flat().map((word) => ({ size: row.size, weight: word.text.length })));
  // The usual (body) size: the size most of the letters on the page have.
  const bodySize = weightedMedian(sized) || 10;
  const blocks: Block[] = [];

  const tables = findTables(rows);
  const tableAt = new Map(tables.map((table) => [table.first, table]));
  const textRight = rows.length ? Math.max(...rows.map((row) => row.right)) : pageWidth;
  const gaps: number[] = [];
  for (let index = 1; index < rows.length; index++) {
    const gap = rows[index].top - rows[index - 1].bottom;
    if (gap >= 0) gaps.push(gap);
  }
  const usualGap = gaps.length ? [...gaps].sort((a, b) => a - b)[Math.floor((gaps.length - 1) / 4)] : 0;

  let paragraph: { rows: Row[] } | undefined;
  const flush = () => {
    if (!paragraph) return;
    const list = paragraph.rows;
    const text = joinWords(list.map((row) => row.pieces.map(pieceText).join("\t")));
    const size = median(list.map((row) => row.size));
    const bold = list.every((row) => row.bold);
    const short = text.length <= 120 && list.length <= 3;
    const heading: 0 | 1 | 2 = !short || !/\p{L}/u.test(text) ? 0
      : size >= bodySize * 1.5 ? 1 : size >= bodySize * 1.2 ? 2 : 0;
    blocks.push({ kind: "paragraph", top: list[0].top, text, size, bold, heading, lines: list.length });
    paragraph = undefined;
  };

  for (let index = 0; index < rows.length; index++) {
    const table = tableAt.get(index);
    if (table) {
      flush();
      const width = table.columns.length;
      const tableRows = rows.slice(table.first, table.last + 1);
      const cells = tableRows.map((row) => {
        const out: string[][] = Array.from({ length: width }, () => []);
        for (const piece of row.pieces) {
          const { left, right } = pieceBox(piece);
          out[columnOf(table.columns, left, right)].push(pieceText(piece));
        }
        return out.map((parts) => parts.join(" "));
      });
      blocks.push({
        kind: "table", top: tableRows[0].top, rows: cells, columns: table.columns,
        boldFirstRow: tableRows[0].bold && !tableRows.slice(1).every((row) => row.bold),
      });
      index = table.last;
      continue;
    }
    const row = rows[index];
    const before = paragraph?.rows[paragraph.rows.length - 1];
    const text = row.pieces.map(pieceText).join(" ");
    let starts = !before;
    if (before) {
      const gap = row.top - before.bottom;
      const larger = Math.max(row.size, before.size, 1);
      if (gap > Math.max(larger * 0.7, usualGap + larger * 0.4)) starts = true;
      else if (Math.abs(row.size - before.size) > larger * 0.15) starts = true;
      else if (row.bold !== before.bold) starts = true;
      else if (listItem.test(text.trimStart())) starts = true;
      else if (row.pieces.length > 1 || before.pieces.length > 1) starts = true;
      else if (before.right < textRight - larger * 4 && sentenceEnd.test(before.pieces.map(pieceText).join(" "))) starts = true;
    }
    if (starts) {
      flush();
      paragraph = { rows: [] };
    }
    paragraph!.rows.push(row);
  }
  flush();

  const area = pageWidth * pageHeight;
  const seen = new Set<string>();
  pictures.forEach((box, index) => {
    const width = box.right - box.left, height = box.bottom - box.top;
    if (!(width >= tinyPicture && height >= tinyPicture)) return;
    if (rows.length && area > 0 && width * height >= area * backgroundShare) return;
    const key = [box.left, box.top, box.right, box.bottom].map((value) => Math.round(value)).join(",");
    if (seen.has(key)) return;
    seen.add(key);
    blocks.push({ kind: "picture", top: box.top, box, index });
  });
  // Reading order: top to bottom (a stable sort keeps the order of blocks that start together).
  blocks.sort((a, b) => a.top - b.top);
  return { blocks, bodySize, rows };
}

function weightedMedian(values: { size: number; weight: number }[]) {
  const sorted = values.filter((value) => value.size > 0).sort((a, b) => a.size - b.size);
  const total = sorted.reduce((sum, value) => sum + value.weight, 0);
  let seen = 0;
  for (const value of sorted) {
    seen += value.weight;
    if (seen * 2 >= total) return value.size;
  }
  return 0;
}

// ---------------------------------------------------------------------------------------------
// Numbers

/** A number read from a cell, with an Excel number format that shows it as it was written. */
export interface CellNumber { value: number; format?: string }

/** Indian grouping (lakh, crore): 1,23,456 or 12,34,56,789, with an optional fraction. */
const indian = /^\d{1,2}(?:,\d{2})+,\d{3}(?:\.\d+)?$/;
/** International grouping: 1,234,567.89. */
const international = /^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/;
const plain = /^(?:\d+(?:\.\d+)?|\.\d+)$/;

const currencies: [RegExp, string][] = [
  [/^(?:₹|rs\.?|inr)\s*/i, "₹"], [/^\$\s*/, "$"], [/^€\s*/, "€"], [/^£\s*/, "£"],
];

/**
 * Reads a cell as a number when it is one: plain (12.5), grouped (12,345.50 or 1,23,456.78),
 * with ₹, Rs., INR, $, € or £ in front, "/-" after, a minus sign or brackets for a negative
 * amount, or % after. Text that only looks like a number stays text: codes with a leading zero
 * (PIN codes, IDs), long digit strings (phone, account and Aadhaar numbers), dates and anything else.
 */
export function readNumber(raw: string): CellNumber | undefined {
  let text = raw.trim().replace(/\u00A0/g, " ");
  if (!text || text.length > 40) return undefined;
  let negative = false;
  if (/^\(.*\)$/.test(text)) {
    negative = true;
    text = text.slice(1, -1).trim();
  }
  if (/^[-−]/.test(text)) {
    negative = !negative;
    text = text.slice(1).trim();
  }
  let symbol = "";
  for (const [pattern, sign] of currencies) {
    if (pattern.test(text)) {
      symbol = sign;
      text = text.replace(pattern, "");
      break;
    }
  }
  if (/^[-−]/.test(text) && !negative) {
    negative = true;
    text = text.slice(1).trim();
  }
  text = text.replace(/\s*\/-$/, "");
  let percent = false;
  if (/\s*%$/.test(text)) {
    percent = true;
    text = text.replace(/\s*%$/, "");
  }
  if (!text) return undefined;
  const fraction = text.includes(".") ? text.length - text.indexOf(".") - 1 : 0;
  const decimals = fraction ? "." + "0".repeat(Math.min(fraction, 10)) : "";
  let format: string | undefined;
  if (indian.test(text)) {
    format = `[>=10000000]##\\,##\\,##\\,##0${decimals};[>=100000]##\\,##\\,##0${decimals};##,##0${decimals}`;
  } else if (international.test(text)) {
    format = `#,##0${decimals}`;
  } else if (plain.test(text)) {
    const whole = text.split(".")[0];
    if (whole.length > 1 && whole.startsWith("0")) return undefined;
    if (!fraction && whole.length >= 10) return undefined;
    if (decimals) format = `0${decimals}`;
  } else return undefined;
  const digits = text.replace(/,/g, "");
  if (digits.replace(".", "").length > 15) return undefined;
  let value = Number(digits);
  if (!Number.isFinite(value)) return undefined;
  if (negative) value = -value;
  if (percent) {
    value = Number((value / 100).toPrecision(15));
    format = `0${decimals}%`;
  }
  if (symbol) {
    const quoted = `"${symbol}"`;
    format = (format ?? "0").split(";").map((section) => section.replace(/^(\[[^\]]*\])?/, `$1${quoted}`)).join(";");
  }
  return format ? { value, format } : { value };
}

// ---------------------------------------------------------------------------------------------
// Pages as Word blocks and as sheets

/** A page's blocks for Word. `picture(index)` gives the cut-out picture (or nothing to leave it out). */
export function wordBlocks(layout: PageLayout, picture: (index: number) => Picture | undefined): DocBlock[] {
  const out: DocBlock[] = [];
  for (const block of layout.blocks) {
    if (block.kind === "paragraph") {
      const relative = block.size / (layout.bodySize || block.size || 1);
      const size = Math.abs(relative - 1) < 0.15 ? undefined : Math.min(48, Math.max(6, Math.round(11 * relative * 2) / 2));
      out.push({ kind: "paragraph", text: block.text, bold: block.bold, size, heading: block.heading || undefined });
    } else if (block.kind === "table") {
      out.push({
        kind: "table", rows: block.rows, boldFirstRow: block.boldFirstRow,
        // Each column as wide as the space from its start to the next column's start.
        widths: block.columns.map(([start, end], index) => (block.columns[index + 1]?.[0] ?? end + 6) - start),
      });
    } else {
      const found = picture(block.index);
      if (found) out.push({ kind: "picture", picture: found });
    }
  }
  return out;
}

/** A page's text as plain lines (pieces apart on a line are joined with a tab). */
export function layoutText(layout: PageLayout) {
  return layout.rows.map((row) => row.pieces.map(pieceText).join("\t")).join("\n");
}

/**
 * A page as sheet rows: each table row's cells in their own columns, other text in the first
 * column (pieces apart on one line in the next columns), numbers as numbers, a blank row between
 * a table and the text around it. Column widths follow the longest text, in characters.
 */
export function sheetRows(layout: PageLayout): Pick<Sheet, "rows" | "widths" | "boldRows"> {
  const rows: SheetCell[][] = [];
  const boldRows: number[] = [];
  const cell = (text: string): SheetCell => readNumber(text) ?? text;
  let previous: Block["kind"] | undefined;
  for (const block of layout.blocks) {
    if (block.kind === "picture") continue;
    if (previous && (block.kind === "table" || previous === "table")) rows.push([]);
    if (block.kind === "table") {
      block.rows.forEach((cells, index) => {
        if (index === 0 && block.boldFirstRow) boldRows.push(rows.length);
        rows.push(cells.map((text) => (text ? cell(text) : undefined)));
      });
    } else {
      if (block.bold || block.heading) boldRows.push(rows.length);
      const pieces = block.text.split("\t");
      rows.push(pieces.map(cell));
    }
    previous = block.kind;
  }
  const widths: number[] = [];
  for (const row of rows) {
    row.forEach((value, column) => {
      const length = value === undefined ? 0 : typeof value === "string" ? value.length : String(value.value).length + 3;
      widths[column] = Math.max(widths[column] ?? 8, Math.min(60, length + 2));
    });
  }
  // The first column holds whole paragraphs: keep it to a readable width.
  if (widths.length) widths[0] = Math.min(widths[0], 60);
  return { rows, widths: Array.from(widths, (width) => width ?? 8), boldRows };
}

// ---------------------------------------------------------------------------------------------
// Names and limits

export type OfficeKind = "word" | "excel" | "powerpoint";

export const officeExtensions: Record<OfficeKind, "docx" | "xlsx" | "pptx"> = { word: "docx", excel: "xlsx", powerpoint: "pptx" };

/** "report.pdf" → "report.docx". */
export function officeFileName(pdfName: string, kind: OfficeKind) {
  const base = pdfName.replace(/\.pdf$/i, "").replace(/[\\/:*?"<>|]+/g, "-").trim() || "document";
  return `${base}.${officeExtensions[kind]}`;
}

/** Most pages one job converts, and the largest PDF a page opens. */
export const maxOfficePages = 300;
export const maxOfficeBytes = 200 * 1024 ** 2;

/** Pages are drawn as pictures at this resolution (pictures cut from pages, slides, page looks). */
export const pictureDpi = 150;
