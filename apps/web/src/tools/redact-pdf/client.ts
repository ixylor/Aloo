import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { maxBoxes } from "../../lib/hide-details";
import { editedName } from "../../lib/pdf-pages";
import { maxRedactBytes } from "../../lib/pdf-redact";
import type { RedactReply, RedactRequest } from "../../workers/pdf-redact";
import { editCoverBoxes } from "../shared/cover-boxes";
import type { CropRect } from "../shared/crop-frame";
import { listenForImages } from "../shared/image-client";
import { element, isPdf, messageOf, pdfWorker, resultRow, stopPdfWorker } from "../shared/pdf-client";
import { openPdfWithPassword } from "../shared/pdf-password";

const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const slot = $("#redact-file");
const status = $("[data-file-status]");
const errorLine = $("[data-file-error]");
const settings = $("#redact-options");
const stage = $("#redact-stage");
const canvas = stage.querySelector("canvas")!;
const previous = $<HTMLButtonElement>("#redact-previous");
const next = $<HTMLButtonElement>("#redact-next");
const pageLabel = $("#redact-page");
const add = $<HTMLButtonElement>("#redact-add");
const repeat = $<HTMLButtonElement>("#redact-repeat");
const all = $<HTMLInputElement>("#redact-all");
const count = $("#redact-count");
const go = $<HTMLButtonElement>("#redact-go");
const results = $("#redact-results");
const links: string[] = [];
const onPages = new Map<number, CropRect[]>();

let selection: AbortController | undefined;
let saving: AbortController | undefined;
let stopPreview: (() => void) | undefined;
let current: { file: File; password?: string; pages: number; page: number } | undefined;
let drawing = false;

const editor = editCoverBoxes({
  stage, surface: canvas, add, limit: $("#redact-limit"), list: $<HTMLUListElement>("#redact-boxes"),
  begin() {
    clearResult();
    refresh();
  },
  change() {
    if (!current) return;
    const boxes = editor.boxes.map(toShares);
    if (boxes.length) onPages.set(current.page, boxes);
    else onPages.delete(current.page);
    setError("");
    clearResult();
    refresh();
  },
});

function toShares(box: CropRect): CropRect {
  const x = box.x / canvas.width;
  const y = box.y / canvas.height;
  return { x, y, width: Math.min(box.width / canvas.width, 1 - x), height: Math.min(box.height / canvas.height, 1 - y) };
}

function clearResult() {
  if (saving) {
    saving.abort();
    stopPdfWorker();
    saving = undefined;
  }
  for (const url of links.splice(0)) URL.revokeObjectURL(url);
  results.hidden = true;
  results.replaceChildren();
}

function setError(message: string) {
  errorLine.textContent = message;
  errorLine.hidden = !message;
}

function refresh() {
  const boxes = [...onPages.values()].reduce((total, page) => total + page.length, 0);
  const pages = onPages.size;
  count.textContent = `${boxes} ${boxes === 1 ? "box" : "boxes"} on ${pages} ${pages === 1 ? "page" : "pages"}`;
  const busy = drawing || Boolean(saving) || editor.dragging;
  previous.disabled = !current || busy || current.page === 0;
  next.disabled = !current || busy || current.page >= current.pages - 1;
  const pageHidden = Boolean(stage.hidden);
  add.disabled = !current || pageHidden || editor.boxes.length >= maxBoxes;
  repeat.disabled = !current || pageHidden || editor.dragging || !editor.selected || current.pages < 2;
  go.disabled = !current || pageHidden || busy || !boxes;
}

async function showPage(page: number) {
  if (!current || !selection || drawing) return;
  const chosen = current;
  const { signal } = selection;
  drawing = true;
  chosen.page = page;
  stage.hidden = true;
  editor.show();
  pageLabel.textContent = `Page ${page + 1} of ${chosen.pages}`;
  setError("");
  refresh();
  try {
    const { renderPage } = await import("../../lib/pdf-render-client");
    const bitmap = await renderPage(chosen.file, page, { width: 600, maxPixels: 4_000_000, password: chosen.password, signal });
    try {
      signal.throwIfAborted();
      const context = canvas.getContext("2d");
      if (!context) throw new Error("This browser could not show the page.");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      context.drawImage(bitmap, 0, 0);
      editor.show(canvas, onPages.get(page)?.map(({ x, y, width, height }) => ({
        x: x * canvas.width, y: y * canvas.height, width: width * canvas.width, height: height * canvas.height,
      })));
      stage.hidden = false;
    } finally {
      bitmap.close();
    }
  } catch (error) {
    if (!signal.aborted) setError(messageOf(error, "This page could not be shown."));
  } finally {
    if (!signal.aborted) {
      drawing = false;
      refresh();
    }
  }
}

function reset() {
  selection?.abort();
  clearResult();
  stopPreview?.();
  current = undefined;
  drawing = false;
  onPages.clear();
  stage.hidden = settings.hidden = true;
  editor.show();
  canvas.width = canvas.height = 1;
  all.checked = false;
  status.textContent = "";
  setError("");
  refresh();
}

async function open(files: FileList | File[]) {
  const file = files[0];
  if (!file) return;
  reset();
  const { signal } = selection = new AbortController();
  status.textContent = `Opening ${file.name}…`;
  try {
    if (file.size > maxRedactBytes) throw new Error("Choose a PDF up to 100 MB.");
    const { pageCount, stopPdfRenderWorker } = await import("../../lib/pdf-render-client");
    signal.throwIfAborted();
    stopPreview = stopPdfRenderWorker;
    const opened = await openPdfWithPassword(slot, file, signal, (password) => pageCount(file, { signal, password }), setError);
    signal.throwIfAborted();
    if (!opened) {
      status.textContent = "";
      setError("");
      return;
    }
    current = { file, ...opened, page: 0 };
    status.textContent = files.length > 1 ? `Using the first PDF, ${file.name}.` : file.name;
    settings.hidden = false;
    await showPage(0);
  } catch (error) {
    if (signal.aborted) return;
    status.textContent = "";
    setError(messageOf(error, "This PDF could not be opened."));
  }
}

function repeatBox() {
  if (!current || !editor.selected || editor.dragging) return;
  const box = toShares(editor.selected);
  const target: number[] = [];
  for (let page = 0; page < current.pages; page++) {
    if (page === current.page) continue;
    const boxes = onPages.get(page) ?? [];
    if (boxes.some(({ x, y, width, height }) =>
      x === box.x && y === box.y && width === box.width && height === box.height)) continue;
    if (boxes.length >= maxBoxes) {
      setError(`Page ${page + 1} already has 50 boxes. Remove a box there first.`);
      return;
    }
    target.push(page);
  }
  for (const page of target) onPages.set(page, [...(onPages.get(page) ?? []), box]);
  if (target.length) clearResult();
  setError("");
  refresh();
}

async function make() {
  if (!current || go.disabled) return;
  clearResult();
  stopPreview?.();
  const controller = saving = new AbortController();
  const { signal } = controller;
  const { file, password } = current;
  const boxes = [...onPages].flatMap(([page, boxes]) => boxes.map((box) => ({ ...box, page })));
  const request: RedactRequest = { file, password, boxes, allPictures: all.checked };
  const row = resultRow(results, "Making and checking the PDF…", links, controller);
  refresh();
  try {
    const reply = await runTask<RedactReply>(pdfWorker(), "redact", request, {
      signal, onProgress: (value) => { row.progress.value = value; },
    });
    signal.throwIfAborted();
    row.done(editedName(file.name, "hidden"), reply.blob, reply.pages, reply.milliseconds);
    if (reply.fallback) {
      row.row.append(element("p", "Every page was turned into a picture because some hidden details could not safely be removed on their own."));
    } else if (reply.allPictures) {
      row.row.append(element("p", "Every page is now a picture. Its words cannot be searched or copied."));
    }
    row.row.append(element("p", "What you covered is removed from the new file. Pages with a box are now pictures: their words cannot be searched or copied. Check every page before you share it. Your original file is not changed."));
  } catch (error) {
    if (!signal.aborted) row.fail(error);
  } finally {
    if (saving === controller) {
      saving = undefined;
      stopPdfWorker();
      refresh();
    }
  }
}

previous.addEventListener("click", () => { if (current) void showPage(current.page - 1); });
next.addEventListener("click", () => { if (current) void showPage(current.page + 1); });
stage.addEventListener("focusin", refresh);
repeat.addEventListener("click", repeatBox);
all.addEventListener("change", () => { clearResult(); refresh(); });
go.addEventListener("click", () => void make());
listenForImages((files) => void open(files), isPdf);
window.addEventListener("pagehide", reset);
