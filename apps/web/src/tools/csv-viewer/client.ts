import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { takeFile } from "../../lib/saved-data";
import { save } from "../../lib/save";
import type { CleanOptions, TableFormat } from "../../lib/table-files";
import { listenForImages } from "../shared/image-client";
import { photoWorker } from "../shared/photo-worker";
import type { TableSummary, TableView } from "./worker";

const clean = document.querySelector<HTMLFieldSetElement>("#csv-clean")!;
const status = document.querySelector<HTMLElement>("#csv-status")!;
const errorBox = document.querySelector<HTMLElement>("#csv-error")!;
const result = document.querySelector<HTMLElement>("#csv-result")!;
const find = document.querySelector<HTMLInputElement>("#csv-find")!;
const found = document.querySelector<HTMLElement>("#csv-found")!;
const scroll = document.querySelector<HTMLElement>("#csv-scroll")!;
const table = scroll.querySelector("table")!;
const header = table.tHead!.rows[0];
const body = table.tBodies[0];
const formulaNote = document.querySelector<HTMLElement>("#csv-formulas")!;
const format = document.querySelector<HTMLSelectElement>("#csv-format")!;
const onlyFound = document.querySelector<HTMLInputElement>("#csv-only-found")!;
const download = document.querySelector<HTMLAnchorElement>("#csv-download")!;
const worker = photoWorker(() => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }));
const number = new Intl.NumberFormat("en-US");
const rowHeight = 36;
// Keep the scroll area within browsers' maximum layout height.
const maxScrollHeight = 8_000_000;

let source: File | undefined;
let opening: AbortController | undefined;
let updating: AbortController | undefined;
let saving: AbortController | undefined;
let scrolling: AbortController | undefined;
let timer: ReturnType<typeof setTimeout>;
let model: TableSummary | undefined;
let sort: TableView["sort"];
let renderedStart = 0;

function showError(error: unknown) {
  errorBox.textContent = error instanceof Error ? error.message : "Could not work with this table.";
  errorBox.hidden = false;
}

function count(value: number, unit: string) {
  return `${number.format(value)} ${unit}${value === 1 ? "" : "s"}`;
}

function renderHeadings(view: TableSummary) {
  const buttons = [...header.querySelectorAll("button")];
  table.style.inlineSize = `${view.columns * 10}rem`;
  const names = Array.from({ length: view.columns }, (_, column) => view.heading[column] || `Column ${column + 1}`);
  if (buttons.length !== names.length || names.some((name, column) => name !== buttons[column].textContent)) {
    header.replaceChildren();
    for (const [column, name] of names.entries()) {
      const cell = document.createElement("th");
      cell.scope = "col";
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = button.title = name;
      button.addEventListener("click", () => {
        if (sort?.column !== column) sort = { column, descending: false };
        else sort = sort.descending ? undefined : { column, descending: true };
        queueUpdate();
      });
      cell.append(button);
      header.append(cell);
    }
  }
  for (const [column, cell] of [...header.cells].entries()) {
    cell.setAttribute("aria-sort", sort?.column === column ? sort.descending ? "descending" : "ascending" : "none");
  }
}

function windowPosition(view: TableSummary) {
  const windowRows = view.firstRows.length;
  const height = Math.min(view.found * rowHeight, maxScrollHeight);
  const spareHeight = height - windowRows * rowHeight;
  const lastStart = view.found - windowRows;
  return { spareHeight, lastStart };
}

function renderRows(view: TableSummary, start: number, rows: string[][]) {
  const fragment = document.createDocumentFragment();
  function spacer(height: number) {
    if (height <= 0) return;
    const row = document.createElement("tr");
    row.setAttribute("aria-hidden", "true");
    const cell = row.insertCell();
    cell.colSpan = view.columns;
    cell.style.height = `${height}px`;
    fragment.append(row);
  }
  const { spareHeight, lastStart } = windowPosition(view);
  const top = lastStart ? Math.round(start / lastStart * spareHeight) : 0;
  spacer(top);
  for (const [index, values] of rows.entries()) {
    const row = document.createElement("tr");
    row.setAttribute("aria-rowindex", String(start + index + 2));
    for (let column = 0; column < view.columns; column++) {
      const span = document.createElement("span");
      span.textContent = span.title = values[column] ?? "";
      row.insertCell().append(span);
    }
    fragment.append(row);
  }
  spacer(spareHeight - top);
  renderedStart = start;
  body.replaceChildren(fragment);
}

function currentStart(view: TableSummary) {
  const { spareHeight, lastStart } = windowPosition(view);
  return spareHeight > 0 ? Math.min(lastStart, Math.floor(Math.max(0, scroll.scrollTop) * lastStart / spareHeight)) : 0;
}

async function showWindow() {
  const view = model;
  if (!view || scrolling || updating) return;
  const start = currentStart(view);
  if (renderedStart === start) return;
  const controller = scrolling = new AbortController();
  const { signal } = controller;
  try {
    const rows = await runTask<string[][]>(worker.start(), "window", start, { signal });
    renderRows(view, start, rows);
  } catch (error) {
    if (!signal.aborted) {
      showError(error);
      return;
    }
  } finally {
    if (scrolling === controller) scrolling = undefined;
  }
  if (!signal.aborted && start !== currentStart(view)) void showWindow();
}

async function update() {
  const controller = updating = new AbortController();
  const { signal } = controller;
  const checked = Object.fromEntries([...clean.querySelectorAll("input")].map((input) => [input.name, input.checked])) as CleanOptions;
  const request: TableView = { clean: checked, sort, query: find.value };
  try {
    const view = await runTask<TableSummary>(worker.start(), "view", request, { signal });
    model = view;
    renderHeadings(view);
    table.setAttribute("aria-rowcount", String(view.found + 1));
    renderRows(view, 0, view.firstRows);
    scroll.scrollTop = 0;
    status.textContent = `${count(view.rows, "row")}, ${count(view.columns, "column")}`;
    found.textContent = request.query.trim() ? `${count(view.found, "row")} found` : "";
    formulaNote.hidden = !view.formulas;
    scroll.hidden = !view.columns;
    result.hidden = false;
    download.removeAttribute("aria-disabled");
  } catch (error) {
    if (!signal.aborted) {
      status.textContent = "";
      showError(error);
    }
  } finally {
    if (updating === controller) updating = undefined;
  }
}

function queueUpdate(delay = 0) {
  clearTimeout(timer);
  updating?.abort();
  scrolling?.abort();
  saving?.abort();
  model = undefined;
  download.setAttribute("aria-disabled", "true");
  errorBox.hidden = true;
  if (delay) timer = setTimeout(update, delay);
  else void update();
}

async function open(file: File) {
  source = file;
  clearTimeout(timer);
  opening?.abort();
  updating?.abort();
  scrolling?.abort();
  saving?.abort();
  worker.stop();
  const { signal } = opening = new AbortController();
  model = sort = undefined;
  find.value = "";
  result.hidden = errorBox.hidden = clean.disabled = true;
  status.textContent = `Opening ${file.name}…`;
  try {
    await runTask(worker.start(), "open", file, { signal });
    clean.disabled = false;
    scroll.scrollLeft = 0;
    queueUpdate();
  } catch (error) {
    if (!signal.aborted) {
      status.textContent = "";
      showError(error);
    }
  }
}

download.addEventListener("click", async (event) => {
  event.preventDefault();
  if (!source || !model || saving) return;
  const file = source;
  const selection = format.value as TableFormat;
  const controller = saving = new AbortController();
  const { signal } = controller;
  download.textContent = "Preparing download…";
  errorBox.hidden = true;
  try {
    const blob = await runTask<Blob>(worker.start(), "save", { format: selection, onlyFound: onlyFound.checked }, { signal });
    const name = file.name.replace(/\.[^.]+$/, "") || "table";
    save(blob, `${name}-clean.${selection === "tsv" ? "tsv" : "csv"}`);
  } catch (error) {
    if (!signal.aborted) showError(error);
  } finally {
    if (saving === controller) {
      saving = undefined;
      download.textContent = "Download";
    }
  }
});

clean.addEventListener("change", (event) => {
  if ((event.target as HTMLInputElement).name === "emptyColumns") sort = undefined;
  queueUpdate();
});
find.addEventListener("input", () => queueUpdate(100));
scroll.addEventListener("scroll", showWindow, { passive: true });
listenForImages(([file]) => { if (file) void open(file); }, (file) => /\.(csv|tsv|tab)$/i.test(file.name));
takeFile("/csv-viewer").then((file) => { if (file && !source) void open(file); }).catch(() => {});
window.addEventListener("pagehide", (event) => {
  if (event.persisted) return;
  clearTimeout(timer);
  opening?.abort();
  updating?.abort();
  scrolling?.abort();
  saving?.abort();
  worker.stop();
});
