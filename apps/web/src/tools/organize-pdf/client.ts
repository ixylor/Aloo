import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { takeFile } from "../../lib/saved-data";
import { formatBytes } from "../../lib/format";
import { editedName, maxPdfTotalBytes, pageCount as pagesLabel } from "../../lib/pdf-pages";
import {
  dropPages, insertAfter, isBlank, maxOrganizePages, movePages, pageLabel, pagesOf, removePages, turnPages,
  type BlankSize, type OrganizePage,
} from "../../lib/pdf-organize";
import { pageCount, PdfRenderError, renderPage, stopPdfRenderWorker } from "../../lib/pdf-render-client";
import { listenForImages } from "../shared/image-client";
import { element, isPdf, messageOf, pdfWorker, resultRow, stopPdfWorker } from "../shared/pdf-client";
import type { OrganizeRequest, PdfReply } from "../../workers/pdfedit";

const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const info = $<HTMLElement>("#pdf-file");
const unlockForm = $<HTMLFormElement>("#organize-unlock");
const passwordLabel = $<HTMLElement>("#organize-password-label");
const passwordInput = $<HTMLInputElement>("#organize-password");
const skip = $<HTMLButtonElement>("#organize-skip");
const editor = $<HTMLElement>("#organize-editor");
const tools = $<HTMLElement>("#organize-tools");
const undoButton = $<HTMLButtonElement>("#organize-undo");
const count = $<HTMLElement>("#organize-count");
const grid = $<HTMLOListElement>("#organize-pages");
const more = $<HTMLButtonElement>("#organize-more");
const blankChoice = $<HTMLSelectElement>("#organize-blank");
const insert = $<HTMLButtonElement>("#organize-insert");
const go = $<HTMLButtonElement>("#organize-go");
const clear = $<HTMLButtonElement>("#organize-clear");
const status = $<HTMLElement>("#organize-status");
const results = $<HTMLElement>("#organize-results");
const picker = $<HTMLInputElement>("#images");

/** A chosen PDF. Its password (if it needs one) stays in this page's memory only until Start over. */
interface Source { file: File; pages: number; password?: string }

let sources: Source[] = [];
let list: OrganizePage[] = [];
let selected = new Set<number>();
let anchor: number | undefined;
let history: OrganizePage[][] = [];
let nextId = 1;
let links: string[] = [];
let active: AbortController | undefined;
let adding: Promise<void> = Promise.resolve();
let session = 0;
const tiles = new Map<number, HTMLLIElement>();

function resetResult() {
  active?.abort();
  active = undefined;
  for (const url of links) URL.revokeObjectURL(url);
  links = [];
  results.hidden = true;
  results.replaceChildren();
}

// Page pictures: drawn one at a time, only while their tile is on screen.
const visible = new Set<number>();
const waiting = new Set<number>();
let drawing = false;
let thumbs = new AbortController();

const observer = new IntersectionObserver((entries) => {
  for (const entry of entries) {
    const id = Number((entry.target as HTMLElement).dataset.id);
    if (entry.isIntersecting) visible.add(id);
    else visible.delete(id);
  }
  void drawThumbs();
}, { root: grid, rootMargin: "300px" });

async function drawThumbs() {
  if (drawing) return;
  drawing = true;
  const run = session;
  try {
    for (;;) {
      const id = [...waiting].find((wanted) => visible.has(wanted));
      if (id === undefined || run !== session) return;
      waiting.delete(id);
      const tile = tiles.get(id);
      const page = list.find((entry) => entry.id === id) ?? null;
      if (!tile || !page || isBlank(page)) continue;
      const source = sources[page.source];
      const canvas = tile.querySelector("canvas")!;
      try {
        const bitmap = await renderPage(source.file, page.page, { width: 120, password: source.password, signal: thumbs.signal });
        if (run !== session) {
          bitmap.close();
          return;
        }
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        canvas.getContext("bitmaprenderer")?.transferFromImageBitmap(bitmap);
        tile.dataset.drawn = "";
      } catch {
        if (run !== session || thumbs.signal.aborted) return;
        canvas.replaceWith(element("small", "Could not show this page"));
      }
      observer.unobserve(tile);
      visible.delete(id);
    }
  } finally {
    drawing = false;
  }
}

function tileFor(page: OrganizePage) {
  let tile = tiles.get(page.id);
  if (tile) return tile;
  tile = element("li");
  tile.dataset.id = String(page.id);
  const button = element("button");
  button.type = "button";
  const frame = element("span");
  frame.className = "frame";
  if (isBlank(page)) {
    const paper = element("span");
    paper.className = "paper";
    paper.dataset.size = page.blank;
    frame.append(paper);
  } else {
    const canvas = element("canvas");
    canvas.width = 85;
    canvas.height = 120;
    frame.append(canvas);
    waiting.add(page.id);
    observer.observe(tile);
  }
  button.append(frame, element("span", pageLabel(page, names())));
  tile.append(button);
  tiles.set(page.id, tile);
  return tile;
}

const names = () => sources.map((source) => source.file.name);

function show() {
  const named = names();
  editor.hidden = !sources.length;
  clear.hidden = !sources.length;
  go.disabled = !list.length || !!active;
  undoButton.disabled = !history.length;
  for (const button of tools.querySelectorAll<HTMLButtonElement>("button:not(#organize-undo)")) button.disabled = !selected.size;
  const size = sources.reduce((sum, source) => sum + source.file.size, 0);
  count.replaceChildren(element("strong", pagesLabel(list.length)),
    ` · from ${sources.length === 1 ? sources[0].file.name : `${sources.length} PDFs`} · ${formatBytes(size)}`);
  grid.replaceChildren(...list.map((page, index) => {
    const tile = tileFor(page);
    tile.dataset.turn = String(page.turn);
    const button = tile.firstElementChild as HTMLButtonElement;
    button.setAttribute("aria-pressed", String(selected.has(page.id)));
    const turn = page.turn ? `, turned ${page.turn}°` : "";
    button.setAttribute("aria-label", `${pageLabel(page, named)}${turn}, number ${index + 1} of ${list.length}`);
    return tile;
  }));
  const live = new Set(list.map((page) => page.id));
  for (const old of history) for (const page of old) live.add(page.id);
  for (const id of [...tiles.keys()]) {
    if (!live.has(id)) {
      observer.unobserve(tiles.get(id)!);
      tiles.delete(id);
      waiting.delete(id);
    }
  }
}

/** Applies a change to the page list, keeping the old list for Undo. */
function change(next: OrganizePage[], message: string) {
  resetResult();
  history.push(list);
  if (history.length > 50) history.shift();
  list = next;
  selected = new Set([...selected].filter((id) => list.some((page) => page.id === id)));
  status.textContent = message;
  show();
}

function chosenLabel() {
  const ids = list.filter((page) => selected.has(page.id));
  if (ids.length !== 1) return `${ids.length} pages`;
  return pageLabel(ids[0], names());
}

function act(action: string) {
  if (action === "undo") {
    const previous = history.pop();
    if (!previous) return;
    resetResult();
    list = previous;
    status.textContent = "Undone.";
    show();
    return;
  }
  if (!selected.size) return;
  const label = chosenLabel();
  if (action === "delete") {
    anchor = undefined;
    change(removePages(list, selected), `Deleted ${label}. Press Undo to bring ${selected.size === 1 ? "it" : "them"} back.`);
    return;
  }
  if (action === "turn-left" || action === "turn-right") {
    change(turnPages(list, selected, action === "turn-left" ? -90 : 90), `Turned ${label} ${action === "turn-left" ? "left" : "right"}.`);
    return;
  }
  const where = action as "left" | "right" | "start" | "end";
  const next = movePages(list, selected, where);
  const at = next.findIndex((page) => selected.has(page.id)) + 1;
  change(next, `Moved ${label}: now number ${at} of ${next.length}.`);
  tiles.get(next[at - 1].id)?.scrollIntoView({ block: "nearest" });
}

function choose(id: number, event: MouseEvent) {
  if (event.shiftKey && anchor !== undefined) {
    const from = list.findIndex((page) => page.id === anchor);
    const to = list.findIndex((page) => page.id === id);
    selected = new Set(list.slice(Math.min(from, to), Math.max(from, to) + 1).map((page) => page.id));
  } else if (event.ctrlKey || event.metaKey) {
    if (selected.has(id)) selected.delete(id);
    else selected.add(id);
    anchor = id;
  } else {
    selected = new Set([id]);
    anchor = id;
  }
  show();
}

// Dragging pages with a mouse, pen or finger.
let drag: { id: number; x: number; y: number; moved: boolean; target?: HTMLLIElement; after?: boolean } | undefined;
let swallowClick = false;

function dropMarker(target: HTMLLIElement | undefined, after?: boolean) {
  if (drag?.target && drag.target !== target) delete drag.target.dataset.drop;
  if (!drag) return;
  drag.target = target;
  drag.after = after;
  if (target) target.dataset.drop = after ? "after" : "before";
}

function endDrag(commit: boolean) {
  if (!drag) return;
  const { moved, target, after } = drag;
  dropMarker(undefined);
  for (const tile of grid.querySelectorAll<HTMLElement>("li[data-dragging]")) delete tile.dataset.dragging;
  drag = undefined;
  if (!moved) return;
  swallowClick = true;
  if (!commit || !target) return;
  const index = list.findIndex((page) => page.id === Number(target.dataset.id));
  const before = after ? list[index + 1]?.id : list[index]?.id;
  const next = dropPages(list, selected, before);
  if (next.every((page, at) => page === list[at])) return;
  const at = next.findIndex((page) => selected.has(page.id)) + 1;
  change(next, `Moved ${chosenLabel()}: now number ${at} of ${next.length}.`);
}

grid.addEventListener("pointerdown", (event) => {
  const tile = (event.target as Element).closest<HTMLLIElement>("li[data-id]");
  swallowClick = false;
  if (!tile || event.button !== 0 || active) return;
  drag = { id: Number(tile.dataset.id), x: event.clientX, y: event.clientY, moved: false };
});
// Moves and the release are followed on the whole page: the pointer may leave the grid.
document.addEventListener("pointermove", (event) => {
  if (!drag) return;
  if (!drag.moved) {
    if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 8) return;
    drag.moved = true;
    if (!selected.has(drag.id)) {
      selected = new Set([drag.id]);
      anchor = drag.id;
      show();
    }
    for (const id of selected) tiles.get(id)?.setAttribute("data-dragging", "");
  }
  const box = grid.getBoundingClientRect();
  if (event.clientY < box.top + 30) grid.scrollBy(0, -12);
  else if (event.clientY > box.bottom - 30) grid.scrollBy(0, 12);
  const over = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLLIElement>("#organize-pages > li");
  if (!over) return dropMarker(undefined);
  const rect = over.getBoundingClientRect();
  dropMarker(over, event.clientX > rect.left + rect.width / 2);
});
document.addEventListener("pointerup", () => endDrag(true));
document.addEventListener("pointercancel", () => endDrag(false));
grid.addEventListener("click", (event) => {
  if (swallowClick) {
    swallowClick = false;
    return;
  }
  const tile = (event.target as Element).closest<HTMLLIElement>("li[data-id]");
  if (tile) choose(Number(tile.dataset.id), event);
});
grid.addEventListener("keydown", (event) => {
  if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
  const tile = (event.target as Element).closest("li");
  const next = event.key === "ArrowLeft" ? tile?.previousElementSibling : tile?.nextElementSibling;
  if (next) {
    event.preventDefault();
    next.querySelector("button")?.focus();
  }
});
tools.addEventListener("click", (event) => {
  const action = (event.target as Element).closest<HTMLButtonElement>("button[data-act]")?.dataset.act;
  if (action) act(action);
});

/** Asks for the password of `file` until it opens or the person cancels; returns it with the page count. */
function askPassword(file: File): Promise<{ password: string; pages: number } | undefined> {
  unlockForm.hidden = false;
  passwordLabel.textContent = `Password of ${file.name}`;
  passwordInput.value = "";
  passwordInput.focus();
  return new Promise((resolve) => {
    const finish = (value: { password: string; pages: number } | undefined) => {
      unlockForm.removeEventListener("submit", submit);
      skip.removeEventListener("click", cancel);
      unlockForm.hidden = true;
      passwordInput.value = "";
      resolve(value);
    };
    const cancel = () => finish(undefined);
    const submit = async (event: SubmitEvent) => {
      event.preventDefault();
      const password = passwordInput.value;
      if (!password) {
        status.textContent = "Type the password of this PDF.";
        return;
      }
      try {
        status.textContent = "Opening…";
        const pages = await pageCount(file, { password });
        status.textContent = "";
        finish({ password, pages });
      } catch (error) {
        status.textContent = error instanceof PdfRenderError && error.code === "wrong-password"
          ? "That password doesn't open this PDF. Capital and small letters must match."
          : messageOf(error, "This PDF could not be read.");
        passwordInput.select();
      }
    };
    unlockForm.addEventListener("submit", submit);
    skip.addEventListener("click", cancel);
  });
}

async function addFile(file: File, run: number) {
  const used = sources.reduce((sum, source) => sum + source.file.size, 0);
  if (used + file.size > maxPdfTotalBytes) {
    status.textContent = `${file.name}: the PDFs would add up to more than 1 GB.`;
    return;
  }
  if (!sources.length) {
    info.hidden = false;
    info.textContent = `${file.name} · ${formatBytes(file.size)} · counting pages…`;
  }
  let opened: { password?: string; pages: number } | undefined;
  try {
    opened = { pages: await pageCount(file) };
  } catch (error) {
    if (run !== session) return;
    if (error instanceof PdfRenderError && error.code === "password-needed") {
      opened = await askPassword(file);
      if (run !== session) return;
      if (!opened) {
        status.textContent = `${file.name} was not added.`;
        if (!sources.length) info.hidden = true;
        return;
      }
    } else {
      status.textContent = `${file.name}: ${messageOf(error, "This PDF could not be read.")}`;
      if (!sources.length) info.hidden = true;
      return;
    }
  }
  if (run !== session) return;
  if (list.length + opened.pages > maxOrganizePages) {
    status.textContent = `${file.name}: that would make more than ${maxOrganizePages.toLocaleString("en")} pages.`;
    return;
  }
  sources.push({ file, pages: opened.pages, password: opened.password });
  const added = pagesOf(sources.length - 1, opened.pages, nextId);
  nextId += opened.pages;
  info.hidden = true;
  if (sources.length === 1) {
    list = added;
    status.textContent = opened.password ? "Opened with its password. The saved PDF will not need one." : "";
    show();
  } else {
    change(insertAfter(list, selected, added), `Added ${pagesLabel(added.length)} from ${file.name}.`);
  }
}

function add(files: FileList | File[]) {
  const chosen = Array.from(files).filter(isPdf);
  if (!chosen.length) {
    status.textContent = "Choose a PDF file.";
    return;
  }
  const run = session;
  for (const file of chosen) adding = adding.then(() => addFile(file, run)).catch(() => undefined);
}

function insertBlank() {
  const size = blankChoice.value as BlankSize;
  const page: OrganizePage = { id: nextId++, blank: size, turn: 0 };
  change(insertAfter(list, selected, [page]), "Added a blank page.");
}

async function save() {
  if (!list.length) return;
  resetResult();
  const controller = new AbortController();
  active = controller;
  // Only the PDFs that still have pages are read.
  const used = [...new Set(list.flatMap((page) => (isBlank(page) ? [] : [page.source])))];
  const pages = list.map((page) => (isBlank(page) ? page : { ...page, source: used.indexOf(page.source) }));
  const name = editedName(sources[0].file.name, "organized");
  const row = resultRow(results, `Making ${name}…`, links, controller);
  go.disabled = true;
  try {
    const request: OrganizeRequest = {
      sources: used.map((index) => ({ file: sources[index].file, password: sources[index].password })),
      pages,
    };
    const reply = await runTask<PdfReply>(pdfWorker(), "organize", request,
      { signal: controller.signal, onProgress(value) { row.progress.value = value; } });
    row.done(name, reply.blob, reply.pages, reply.milliseconds);
  } catch (error) {
    if (!controller.signal.aborted) row.fail(error);
  } finally {
    if (active === controller) active = undefined;
    go.disabled = !list.length;
  }
}

function startOver() {
  session++;
  resetResult();
  thumbs.abort();
  thumbs = new AbortController();
  observer.disconnect();
  tiles.clear();
  visible.clear();
  waiting.clear();
  for (const source of sources) source.password = undefined;
  sources = [];
  list = [];
  history = [];
  selected = new Set();
  anchor = undefined;
  status.textContent = "";
  info.hidden = true;
  unlockForm.hidden = true;
  passwordInput.value = "";
  skip.click();
  show();
}

listenForImages(add, isPdf);
more.addEventListener("click", () => picker.click());
insert.addEventListener("click", insertBlank);
go.addEventListener("click", () => void save());
clear.addEventListener("click", startOver);
takeFile("/organize-pdf").then((handed) => {
  if (handed && !sources.length) add([handed]);
}).catch(() => {
  if (!sources.length) status.textContent = "Could not check for a file from the homepage. You can add it here.";
});
window.addEventListener("pagehide", (event) => {
  if (!event.persisted) {
    startOver();
    stopPdfWorker();
    stopPdfRenderWorker();
  }
});
