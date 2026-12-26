import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { takeFile } from "../../lib/saved-data";
import { formatBytes } from "../../lib/format";
import { bytesText, hexOffset } from "../../lib/compare-files";
import { PageCache, offsetText, parseOffset, rowBytes, rowCount, rowText } from "../../lib/hex-view";
import { listenForImages } from "../shared/image-client";
import type { DetectReply, DetectRequest } from "../../workers/file-type";

const status = document.querySelector<HTMLElement>("#hex-status")!;
const results = document.querySelector<HTMLElement>("#hex-results")!;
const about = document.querySelector<HTMLElement>("#hex-about")!;
const form = document.querySelector<HTMLFormElement>("#hex-go")!;
const input = document.querySelector<HTMLInputElement>("#hex-offset")!;
const view = document.querySelector<HTMLElement>("#hex-view")!;
const spacer = document.querySelector<HTMLElement>("#hex-spacer")!;
const list = document.querySelector<HTMLElement>("#hex-rows")!;

/** Must match the row height in HexViewer.astro. */
const rowHeight = 22;
/** Browsers stop growing an element somewhere above this, so very big files scroll in
 * proportion instead of one pixel per pixel. */
const maxHeight = 8_000_000;
/** Rows drawn above and below the visible ones, so short scrolls show no gap. */
const buffer = 4;

let file: File | undefined;
let cache: PageCache | undefined;
let rows = 0;
/** First visible row when the scrollbar is scaled; set by keys and "Go to offset". */
let pinned = -1;
let pinnedTop = -1;
let marked = -1;
let worker: Worker | undefined;
let active: AbortController | undefined;

function startWorker() {
  if (!worker) {
    worker = new Worker(new URL("../../workers/file-type.ts", import.meta.url), { type: "module" });
    worker.addEventListener("error", stopWorker, { once: true });
  }
  return worker;
}

function stopWorker() {
  worker?.terminate();
  worker = undefined;
}

const scaled = () => rows * rowHeight > maxHeight;
/** Rows that fit fully in the view. */
const fullRows = () => Math.max(1, Math.floor(view.clientHeight / rowHeight));
const lastStart = () => Math.max(0, rows - fullRows());
const scrollRange = () => Math.max(0, view.scrollHeight - view.clientHeight);

function firstRow() {
  if (!scaled()) return Math.floor(view.scrollTop / rowHeight);
  if (pinned >= 0 && Math.abs(view.scrollTop - pinnedTop) < 1) return pinned;
  const range = scrollRange();
  return range ? Math.round((view.scrollTop / range) * lastStart()) : 0;
}

function scrollToRow(row: number) {
  row = Math.min(Math.max(0, Math.floor(row)), lastStart());
  if (scaled()) {
    const range = scrollRange();
    view.scrollTop = lastStart() ? (row / lastStart()) * range : 0;
    pinned = row;
    pinnedTop = view.scrollTop;
  } else {
    view.scrollTop = row * rowHeight;
  }
  draw();
}

function line(row: number, bytes: Uint8Array | null) {
  const node = document.createElement("div");
  const offset = document.createElement("span");
  const hex = document.createElement("span");
  const text = document.createElement("span");
  offset.textContent = offsetText(row * rowBytes);
  if (bytes) {
    const shown = rowText(bytes);
    hex.textContent = shown.hex;
    text.textContent = shown.text;
  }
  if (row === marked) node.dataset.mark = "";
  node.append(offset, hex, text);
  return node;
}

/** Draws only the rows in view (plus a few), reading just the 64 KB pieces they need. */
function draw() {
  if (!cache || !file) return;
  const first = firstRow();
  const start = Math.max(0, first - buffer);
  const end = Math.min(rows, first + fullRows() + 1 + buffer);
  const top = scaled() ? view.scrollTop - (first - start) * rowHeight : start * rowHeight;
  list.style.top = `${Math.max(0, top)}px`;
  const from = start * rowBytes;
  const bytes = cache.bytes(from, end * rowBytes);
  const nodes: HTMLElement[] = [];
  for (let row = start; row < end; row++) {
    const at = row * rowBytes - from;
    nodes.push(line(row, bytes && bytes.subarray(at, at + rowBytes)));
  }
  list.replaceChildren(...nodes);
  if (!bytes) {
    const current = cache;
    Promise.all(PageCache.pagesFor(from, end * rowBytes).map((index) => current.load(index)))
      .then(() => { if (cache === current) draw(); })
      .catch(() => {
        if (cache !== current) return;
        status.textContent = "Could not read this file. It may have been moved or changed; choose it again.";
      });
  }
}

async function open(chosen: File) {
  active?.abort();
  const controller = new AbortController();
  active = controller;
  file = chosen;
  cache = new PageCache(chosen);
  rows = rowCount(chosen.size);
  marked = -1;
  pinned = -1;
  input.value = "";
  status.textContent = "";
  const size = `${formatBytes(chosen.size)} (${bytesText(chosen.size)})`;
  about.textContent = `${chosen.name} · ${size}`;
  if (!chosen.size) {
    results.hidden = true;
    status.textContent = `${chosen.name} is empty: it has no bytes to show.`;
    return;
  }
  results.hidden = false;
  spacer.style.height = `${Math.min(rows * rowHeight, maxHeight)}px`;
  view.scrollTop = 0;
  draw();
  try {
    const reply = await runTask<DetectReply>(startWorker(), "detect", { file: chosen } satisfies DetectRequest, { signal: controller.signal });
    about.textContent = `${chosen.name} · ${size} · File type: ${reply.type ? reply.type.label : "not recognised"}`;
  } catch {
    if (!controller.signal.aborted) stopWorker();
  } finally {
    if (active === controller) active = undefined;
  }
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  if (!file) return;
  const offset = parseOffset(input.value);
  if (offset === null) {
    status.textContent = "Type the offset in hex, for example 1A2B or 0x1A2B.";
    return;
  }
  if (offset >= file.size) {
    status.textContent = `That is past the end of the file. The last byte is at ${hexOffset(file.size - 1)}.`;
    return;
  }
  status.textContent = "";
  marked = Math.floor(offset / rowBytes);
  scrollToRow(marked);
});

view.addEventListener("scroll", draw, { passive: true });
view.addEventListener("keydown", (event) => {
  const first = firstRow();
  const page = Math.max(1, fullRows() - 1);
  const target = ({
    PageDown: first + page, PageUp: first - page, Home: 0, End: rows,
    ArrowDown: first + 1, ArrowUp: first - 1,
  } as Record<string, number>)[event.key];
  if (target === undefined || event.altKey || event.metaKey) return;
  event.preventDefault();
  scrollToRow(target);
});
new ResizeObserver(() => draw()).observe(view);

listenForImages((files) => { if (files[0]) void open(files[0]); }, () => true);
takeFile("/hex-viewer").then((handed) => {
  if (handed && !file) void open(handed);
}).catch(() => {
  if (!file) status.textContent = "Could not check for a file from the homepage. You can add it here.";
});
window.addEventListener("pagehide", (event) => {
  if (!event.persisted) {
    active?.abort();
    stopWorker();
  }
});
