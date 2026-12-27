import { outputFiles } from "../shared/output-file";
import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { takeFile } from "../../lib/saved-data";
import { formatBytes } from "../../lib/format";
import { maxImages, moveItem, pdfFileName, type PageOptions } from "../../lib/pdf-layout";
import { listenForImages } from "../shared/image-client";
import type { ImagesToPdfReply, ImagesToPdfRequest } from "../../workers/pdf";

const list = document.querySelector<HTMLElement>("#pdf-list")!;
const count = document.querySelector<HTMLElement>("#pdf-count")!;
const pages = document.querySelector<HTMLOListElement>("#pdf-pages")!;
const options = document.querySelector<HTMLFieldSetElement>("#pdf-options")!;
const size = document.querySelector<HTMLSelectElement>("#pdf-size")!;
const turn = document.querySelector<HTMLSelectElement>("#pdf-turn")!;
const margin = document.querySelector<HTMLSelectElement>("#pdf-margin")!;
const make = document.querySelector<HTMLButtonElement>("#make-pdf")!;
const clear = document.querySelector<HTMLButtonElement>("#clear-images")!;
const status = document.querySelector<HTMLElement>("#pdf-status")!;
const results = document.querySelector<HTMLElement>("#pdf-results")!;

let files: File[] = [];
let worker: Worker | undefined;
let active: AbortController | undefined;
let link: string | undefined;
let dragged: number | undefined;

function startWorker() {
  if (!worker) {
    worker = new Worker(new URL("../../workers/pdf.ts", import.meta.url), { type: "module" });
    worker.addEventListener("error", stopWorker, { once: true });
  }
  return worker;
}

function stopWorker() {
  worker?.terminate();
  worker = undefined;
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, text = "") {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

function reset() {
  active?.abort();
  active = undefined;
  if (link) URL.revokeObjectURL(link);
  link = undefined;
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

/** Puts the list back on screen; `focus` names the button to focus afterwards, by row and kind. */
function show(focus?: { row: number; kind: "up" | "down" | "remove" }) {
  const total = files.reduce((sum, file) => sum + file.size, 0);
  list.hidden = !files.length;
  make.disabled = !files.length || !!active;
  clear.hidden = !files.length;
  count.replaceChildren(element("strong", `${files.length} ${files.length === 1 ? "picture" : "pictures"}`), ` · ${formatBytes(total)}`);
  pages.replaceChildren(...files.map((file, index) => {
    const row = element("li");
    row.draggable = true;
    row.dataset.index = String(index);
    row.append(
      element("span", `${file.name} · ${formatBytes(file.size)}`),
      button("Up", `Move ${file.name} up`, () => move(index, index - 1, "up"), index === 0),
      button("Down", `Move ${file.name} down`, () => move(index, index + 1, "down"), index === files.length - 1),
      button("Remove", `Remove ${file.name}`, () => remove(index)),
    );
    return row;
  }));
  if (focus) {
    const row = pages.children[Math.min(focus.row, files.length - 1)];
    const buttons = row ? Array.from(row.querySelectorAll("button")) : [];
    const wanted = buttons[{ up: 0, down: 1, remove: 2 }[focus.kind]];
    (wanted && !wanted.disabled ? wanted : buttons.find((node) => !node.disabled))?.focus();
    if (!row) make.focus();
  }
}

function move(from: number, to: number, kind: "up" | "down") {
  if (to < 0 || to >= files.length) return;
  reset();
  files = moveItem(files, from, to);
  status.textContent = `${files[to].name} is now page ${to + 1}.`;
  show({ row: to, kind });
}

function remove(index: number) {
  reset();
  const [gone] = files.splice(index, 1);
  status.textContent = `Removed ${gone.name}.`;
  show({ row: index, kind: "remove" });
}

function add(selection: FileList | File[]) {
  reset();
  const room = maxImages - files.length;
  const chosen = Array.from(selection).slice(0, Math.max(0, room));
  files = [...files, ...chosen];
  status.textContent = chosen.length < selection.length ? `A PDF can have up to ${maxImages} pictures; the rest were left out.` : "";
  show();
}

function chosenOptions(): PageOptions {
  return {
    size: size.value as PageOptions["size"],
    turn: turn.value as PageOptions["turn"],
    margin: margin.value as PageOptions["margin"],
  };
}

async function makePdf() {
  if (!files.length) return;
  reset();
  status.textContent = "";
  const controller = new AbortController();
  active = controller;
  const name = pdfFileName(files.map((file) => file.name));
  const row = element("article");
  row.className = "result";
  const line = element("p", `Making ${name}…`);
  const progress = element("progress");
  progress.max = 1;
  progress.setAttribute("aria-label", `Making ${name}`);
  row.append(line, progress);
  results.replaceChildren(row);
  results.hidden = false;
  make.disabled = true;
  try {
    const reply = await runTask<ImagesToPdfReply>(startWorker(), "imagesToPdf",
      { files, options: chosenOptions() } satisfies ImagesToPdfRequest, {
        signal: controller.signal,
        onProgress(value) { progress.value = value; },
      });
    const seconds = reply.milliseconds / 1000;
    row.dataset.state = "done";
    line.replaceChildren(
      element("strong", name),
      ` · ${reply.pages} ${reply.pages === 1 ? "page" : "pages"} · ${formatBytes(reply.blob.size)} · made in ${seconds < 0.1 ? "under 0.1" : seconds.toFixed(1)} s`,
    );
    progress.remove();
    if (reply.converted) {
      row.append(element("p", reply.converted === reply.pages
        ? "The pictures were not JPG, so they were saved as JPG first."
        : `${reply.converted} of the pictures ${reply.converted === 1 ? "was" : "were"} not JPG, so ${reply.converted === 1 ? "it was" : "they were"} saved as JPG first.`));
    }
    link = URL.createObjectURL(reply.blob);
    const anchor = element("a", `Download ${name}`);
    anchor.className = "download";
    anchor.href = link;
    anchor.download = name;
    outputFiles.set(anchor, reply.blob);
    row.append(anchor);
  } catch (error) {
    if (controller.signal.aborted) return;
    row.dataset.state = "error";
    line.textContent = error instanceof Error ? error.message : "The PDF could not be made.";
    progress.remove();
  } finally {
    if (active === controller) active = undefined;
    make.disabled = !files.length;
  }
}

pages.addEventListener("dragstart", (event) => {
  const row = (event.target as HTMLElement).closest?.("li");
  if (!row || !event.dataTransfer) return;
  dragged = Number(row.dataset.index);
  event.dataTransfer.effectAllowed = "move";
  event.dataTransfer.setData("text/plain", row.dataset.index ?? "");
});
pages.addEventListener("dragover", (event) => {
  const row = (event.target as HTMLElement).closest?.("li");
  if (dragged === undefined || !row) return;
  event.preventDefault();
  for (const other of pages.querySelectorAll("li[data-over]")) if (other !== row) delete (other as HTMLElement).dataset.over;
  row.dataset.over = "";
});
pages.addEventListener("dragleave", (event) => {
  const row = (event.target as HTMLElement).closest?.("li");
  if (row && !row.contains(event.relatedTarget as Node | null)) delete row.dataset.over;
});
pages.addEventListener("drop", (event) => {
  const row = (event.target as HTMLElement).closest?.("li");
  if (dragged === undefined || !row) return;
  event.preventDefault();
  const from = dragged, to = Number(row.dataset.index);
  dragged = undefined;
  if (from === to) return show();
  reset();
  files = moveItem(files, from, to);
  status.textContent = `${files[to].name} is now page ${to + 1}.`;
  show();
});
pages.addEventListener("dragend", () => {
  dragged = undefined;
  for (const other of pages.querySelectorAll("li[data-over]")) delete (other as HTMLElement).dataset.over;
});

listenForImages(add);
size.addEventListener("change", () => { turn.disabled = size.value === "fit"; });
options.addEventListener("change", () => {
  if (!results.hidden && !active) reset();
});
make.addEventListener("click", () => void makePdf());
clear.addEventListener("click", () => {
  reset();
  files = [];
  status.textContent = "";
  show();
});
takeFile("/images-to-pdf").then((handed) => {
  if (handed && !files.length) add([handed]);
}).catch(() => {
  if (!files.length) status.textContent = "Could not check for a file from the homepage. You can add it here.";
});
window.addEventListener("pagehide", (event) => {
  if (!event.persisted) {
    active?.abort();
    stopWorker();
    reset();
  }
});
