import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { takeFile } from "../../lib/saved-data";
import { formatBytes } from "../../lib/format";
import { moveItem } from "../../lib/pdf-layout";
import { maxMergeFiles, mergedName, pageCount } from "../../lib/pdf-pages";
import { listenForImages } from "../shared/image-client";
import { countPages, element, isPdf, messageOf, pdfWorker, resultRow, stopPdfWorker } from "../shared/pdf-client";
import type { MergeRequest, PdfReply } from "../../workers/pdfedit";

const list = document.querySelector<HTMLElement>("#merge-list")!;
const count = document.querySelector<HTMLElement>("#merge-count")!;
const rows = document.querySelector<HTMLOListElement>("#merge-files")!;
const go = document.querySelector<HTMLButtonElement>("#merge-go")!;
const clear = document.querySelector<HTMLButtonElement>("#merge-clear")!;
const status = document.querySelector<HTMLElement>("#merge-status")!;
const results = document.querySelector<HTMLElement>("#merge-results")!;

interface Item { file: File; pages?: number; problem?: string }
let items: Item[] = [];
let links: string[] = [];
let active: AbortController | undefined;

function reset() {
  active?.abort();
  active = undefined;
  for (const url of links) URL.revokeObjectURL(url);
  links = [];
  results.hidden = true;
  results.replaceChildren();
}

function button(text: string, label: string, action: () => void, disabled = false) {
  const node = element("button", text);
  node.type = "button";
  node.setAttribute("aria-label", label);
  node.disabled = disabled;
  node.addEventListener("click", action);
  return node;
}

const ready = () => items.length >= 2 && items.every((item) => item.pages !== undefined);

function show(focus?: { row: number; kind: 0 | 1 | 2 }) {
  list.hidden = !items.length;
  clear.hidden = !items.length;
  go.disabled = !ready() || !!active;
  const pages = items.reduce((sum, item) => sum + (item.pages ?? 0), 0);
  const size = items.reduce((sum, item) => sum + item.file.size, 0);
  count.replaceChildren(element("strong", `${items.length} ${items.length === 1 ? "PDF" : "PDFs"}`),
    ` · ${pageCount(pages)} · ${formatBytes(size)}`);
  rows.replaceChildren(...items.map((item, index) => {
    const row = element("li");
    const detail = item.problem ?? (item.pages === undefined ? "counting pages…" : pageCount(item.pages));
    if (item.problem) row.dataset.state = "error";
    row.append(
      element("span", `${item.file.name} · ${detail} · ${formatBytes(item.file.size)}`),
      button("Up", `Move ${item.file.name} up`, () => move(index, index - 1, 0), index === 0),
      button("Down", `Move ${item.file.name} down`, () => move(index, index + 1, 1), index === items.length - 1),
      button("Remove", `Remove ${item.file.name}`, () => remove(index)),
    );
    return row;
  }));
  if (focus) {
    const row = rows.children[Math.min(focus.row, items.length - 1)];
    const buttons = row ? Array.from(row.querySelectorAll("button")) : [];
    const wanted = buttons[focus.kind];
    (wanted && !wanted.disabled ? wanted : buttons.find((node) => !node.disabled))?.focus();
    if (!row) go.focus();
  }
}

function move(from: number, to: number, kind: 0 | 1) {
  if (to < 0 || to >= items.length) return;
  reset();
  items = moveItem(items, from, to);
  status.textContent = `${items[to].file.name} is now number ${to + 1}.`;
  show({ row: to, kind });
}

function remove(index: number) {
  reset();
  const [gone] = items.splice(index, 1);
  status.textContent = `Removed ${gone.file.name}.`;
  show({ row: index, kind: 2 });
}

async function inspect(item: Item) {
  try {
    item.pages = await countPages(item.file);
  } catch (error) {
    item.problem = messageOf(error, "This PDF could not be read.");
  }
  if (items.includes(item)) {
    show();
    if (item.problem) status.textContent = `${item.file.name}: ${item.problem} Remove it to merge the others.`;
  }
}

function add(selection: FileList | File[]) {
  reset();
  const room = maxMergeFiles - items.length;
  const chosen = Array.from(selection).slice(0, Math.max(0, room)).map((file) => ({ file }) as Item);
  items = [...items, ...chosen];
  status.textContent = chosen.length < selection.length ? `Merge up to ${maxMergeFiles} PDFs at a time; the rest were left out.`
    : items.length === 1 ? "Add at least one more PDF." : "";
  show();
  for (const item of chosen) void inspect(item);
}

async function merge() {
  if (!ready()) return;
  reset();
  status.textContent = "";
  const controller = new AbortController();
  active = controller;
  const name = mergedName(items.map((item) => item.file.name));
  const row = resultRow(results, `Making ${name}…`, links, controller);
  go.disabled = true;
  try {
    const reply = await runTask<PdfReply>(pdfWorker(), "merge",
      { files: items.map((item) => item.file) } satisfies MergeRequest,
      { signal: controller.signal, onProgress(value) { row.progress.value = value; } });
    row.done(name, reply.blob, reply.pages, reply.milliseconds);
  } catch (error) {
    if (!controller.signal.aborted) row.fail(error);
  } finally {
    if (active === controller) active = undefined;
    go.disabled = !ready();
  }
}

listenForImages(add, isPdf);
go.addEventListener("click", () => void merge());
clear.addEventListener("click", () => {
  reset();
  items = [];
  status.textContent = "";
  show();
});
takeFile("/merge-pdf").then((handed) => {
  if (handed && !items.length) add([handed]);
}).catch(() => {
  if (!items.length) status.textContent = "Could not check for a file from the homepage. You can add it here.";
});
window.addEventListener("pagehide", (event) => {
  if (!event.persisted) {
    reset();
    stopPdfWorker();
  }
});
