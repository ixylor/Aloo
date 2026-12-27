/// <reference lib="webworker" />

import { serveTasks } from "../../../../../packages/worker-runtime/src/index";
import { cleanTable, countColumns, filterRows, readTable, saveTable, sortRows, type CleanOptions, type TableFormat } from "../../lib/table-files";

export interface TableView {
  clean: CleanOptions;
  sort?: { column: number; descending: boolean };
  query: string;
}

export interface TableSummary {
  heading: string[];
  columns: number;
  rows: number;
  found: number;
  formulas: boolean;
  firstRows: string[][];
}

export const windowSize = 18;
let original: string[][] = [];
let cleanKey = "";
let sortedKey = "";
let heading: string[] = [];
let body: string[][] = [];
let ordered: string[][] = [];
let found: string[][] = [];
let columns = 0;
let formulas = false;

function shorten(cell: string) {
  return cell.length > 500 ? cell.slice(0, 500) + "…" : cell;
}

function windowAt(start: number) {
  return found.slice(start, start + windowSize).map((row) => row.map(shorten));
}

function update({ clean, sort, query }: TableView): TableSummary {
  const key = JSON.stringify(clean);
  if (key !== cleanKey) {
    const { trim, emptyRows, emptyColumns, duplicates, header = true } = clean;
    const rows = trim || emptyRows || emptyColumns || duplicates ? cleanTable(original, clean).rows : original;
    columns = countColumns(rows);
    heading = header ? rows[0] ?? [] : [];
    body = header ? rows.slice(1) : rows;
    formulas = rows.some((row) => row.some((cell) => /^[=+\-@]/.test(cell)));
    cleanKey = key;
    sortedKey = "";
  }
  const order = JSON.stringify(sort ?? null);
  if (order !== sortedKey) {
    ordered = sort && sort.column < columns ? sortRows(body, sort.column, sort.descending) : body;
    sortedKey = order;
  }
  found = query.trim() ? filterRows(ordered, query) : ordered;
  return { heading: heading.map(shorten), columns, rows: body.length, found: found.length, formulas, firstRows: windowAt(0) };
}

serveTasks<{ open: File; view: TableView; window: number; save: { format: TableFormat; onlyFound: boolean } }>(
  self as unknown as DedicatedWorkerGlobalScope, {
    async open(file) {
      if (file.size > 100 * 1024 * 1024) throw new Error("Choose a CSV or TSV file up to 100 MB.");
      original = readTable(new Uint8Array(await file.arrayBuffer()), /\.(tsv|tab)$/i.test(file.name));
    },
    view: update,
    window: windowAt,
    save({ format, onlyFound }) {
      const rows = onlyFound ? found : ordered;
      return saveTable(heading.length ? [heading, ...rows] : rows, format);
    },
  },
);
