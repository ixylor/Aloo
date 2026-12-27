import { detectDelimiter, parseCsv, rowsToCsv } from "./text";

export interface CleanOptions {
  trim?: boolean;
  emptyRows?: boolean;
  emptyColumns?: boolean;
  duplicates?: boolean;
  header?: boolean;
}

export function countColumns(rows: readonly (readonly string[])[]) {
  return rows.reduce((width, row) => Math.max(width, row.length), 0);
}

export function cleanTable(rows: readonly (readonly string[])[], options: CleanOptions = {}) {
  const { trim, emptyRows, emptyColumns, duplicates, header = true } = options;
  const cleaned = rows.map((row) => trim ? row.map((cell) => cell.trim()) : [...row]);
  const width = countColumns(cleaned);
  const occupied = new Set<number>();
  const kept = emptyRows
    ? cleaned.filter((row, index) => (header && index === 0) || row.some((cell) => cell !== ""))
    : cleaned;
  let projected = kept;
  if (emptyColumns) {
    for (const row of kept) row.forEach((cell, column) => { if (cell !== "") occupied.add(column); });
    projected = kept.map((row) => row.filter((_, column) => occupied.has(column)));
  }
  const seen = new Set<string>();
  const unique = duplicates ? projected.filter((row, index) => {
    if (header && index === 0) return true;
    const key = JSON.stringify(row);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }) : projected;
  return {
    rows: unique,
    removedRows: rows.length - unique.length,
    removedColumns: emptyColumns ? width - occupied.size : 0,
  };
}

const byText = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });

function numericCell(cell: string) {
  const plain = cell.replace(/^₹\s*|([+-])₹\s*|,/g, "$1");
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(plain)) return NaN;
  const value = Number(plain);
  return Number.isFinite(value) ? value : NaN;
}

export function sortRows<T extends readonly string[]>(rows: readonly T[], column: number, descending = false): T[] {
  const keys = new Map<string, number>();
  function number(cell: string) {
    if (!keys.has(cell)) keys.set(cell, numericCell(cell));
    return keys.get(cell)!;
  }
  return [...rows].sort((a, b) => {
    const left = a[column]?.trim() ?? "";
    const right = b[column]?.trim() ?? "";
    if (!left || !right) return Number(!left) - Number(!right);
    const x = number(left);
    const y = number(right);
    const order = Number.isNaN(x) || Number.isNaN(y)
      ? Number(Number.isNaN(x)) - Number(Number.isNaN(y)) || byText.compare(left, right)
      : x - y;
    return descending ? -order : order;
  });
}

export function filterRows<T extends readonly string[]>(rows: readonly T[], query: string): T[] {
  const needle = query.trim().toLowerCase();
  return needle ? rows.filter((row) => row.some((cell) => cell.toLowerCase().includes(needle))) : [...rows];
}

export function readAs(bytes: Uint8Array, requested = "auto") {
  const utf16 = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le"
    : bytes[0] === 0xfe && bytes[1] === 0xff ? "utf-16be" : undefined;
  function decode(encoding: string, guessed = false, fatal = false) {
    const decoder = new TextDecoder(encoding, { fatal });
    return { text: decoder.decode(bytes), encoding: decoder.encoding, guessed };
  }
  if (requested !== "auto") return decode(requested === "utf-16" ? utf16 ?? "utf-16le" : requested);
  if (utf16) return decode(utf16);
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return decode("utf-8");
  try {
    return decode("utf-8", false, true);
  } catch {
    return decode("windows-1252", true);
  }
}

export type TextEncoding = "utf-8" | "utf-8-bom" | "utf-16le";

export function writeAs(text: string, encoding: TextEncoding): Uint8Array<ArrayBuffer> {
  if (encoding === "utf-16le") {
    const bytes = new Uint8Array(2 + text.length * 2);
    const view = new DataView(bytes.buffer);
    view.setUint16(0, 0xfeff, true);
    for (let i = 0; i < text.length; i++) view.setUint16(2 + i * 2, text.charCodeAt(i), true);
    return bytes;
  }
  return new TextEncoder().encode(encoding === "utf-8-bom" ? "\uFEFF" + text : text);
}

export function readTable(bytes: Uint8Array, tabSeparated = false) {
  const { text } = readAs(bytes);
  if (tabSeparated) return parseCsv(text, false, "\t");
  const detected = detectDelimiter(text);
  // A heading can distinguish semicolon columns from commas used in amounts below it.
  let quoted = false;
  for (let i = 0; i < Math.min(text.length, 65_536); i++) {
    const character = text[i];
    if (character === '"') quoted = !quoted;
    if (!quoted && (character === "\n" || character === "\r")) {
      const heading = text.slice(0, i);
      const separator = detectDelimiter(heading);
      if (separator !== detected && parseCsv(heading, false, separator)[0]?.length > 1) {
        return parseCsv(text, false, separator);
      }
      break;
    }
  }
  return parseCsv(text, false, detected);
}

export type TableFormat = "utf-8-bom" | "csv" | "tsv";

export function saveTable(rows: string[][], format: TableFormat) {
  const parts: BlobPart[] = format === "utf-8-bom" ? ["\uFEFF"] : [];
  const delimiter = format === "tsv" ? "\t" : ",";
  for (let start = 0; start < rows.length; start += 4096) {
    if (start) parts.push("\n");
    parts.push(rowsToCsv(rows.slice(start, start + 4096), delimiter));
  }
  // A blank last record needs its own newline, or it looks like an ordinary final line break.
  const last = rows.at(-1);
  if (last?.length === 1 && last[0] === "") parts.push("\n");
  return new Blob(parts, { type: format === "tsv" ? "text/tab-separated-values" : "text/csv" });
}
