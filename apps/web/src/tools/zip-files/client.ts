import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { takeFile } from "../../lib/saved-data";
import { formatBytes } from "../../lib/format";
import { sizeChange, zipFileName } from "../../lib/zip";
import type { ZipReply, ZipRequest } from "../../workers/archive";

interface Input { path: string; file: File }

const picker = document.querySelector<HTMLInputElement>("#images")!;
const drop = document.querySelector<HTMLElement>("#drop-image")!;
const folderPicker = document.querySelector<HTMLInputElement>("#folder")!;
const pickFolder = document.querySelector<HTMLButtonElement>("#pick-folder")!;
const chosen = document.querySelector<HTMLElement>("#zip-chosen")!;
const options = document.querySelector<HTMLFieldSetElement>("#zip-options")!;
const make = document.querySelector<HTMLButtonElement>("#make-zip")!;
const clear = document.querySelector<HTMLButtonElement>("#clear-files")!;
const status = document.querySelector<HTMLElement>("#zip-status")!;
const results = document.querySelector<HTMLElement>("#zip-results")!;

let inputs: Input[] = [];
let worker: Worker | undefined;
let active: AbortController | undefined;
let link: string | undefined;

function startWorker() {
  if (!worker) {
    worker = new Worker(new URL("../../workers/archive.ts", import.meta.url), { type: "module" });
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
  status.textContent = "";
}

function showChosen() {
  const total = inputs.reduce((sum, input) => sum + input.file.size, 0);
  chosen.hidden = !inputs.length;
  make.disabled = !inputs.length;
  clear.hidden = !inputs.length;
  const headline = element("p");
  headline.append(element("strong", `${inputs.length} ${inputs.length === 1 ? "file" : "files"}`), ` · ${formatBytes(total)}`);
  const items = element("ul");
  items.append(...inputs.slice(0, 200).map(({ path, file }) => element("li", `${path} · ${formatBytes(file.size)}`)));
  if (inputs.length > 200) items.append(element("li", `and ${inputs.length - 200} more`));
  chosen.replaceChildren(headline, items);
}

function add(files: Input[]) {
  reset();
  inputs = [...inputs, ...files];
  showChosen();
}

const pathOf = (file: File) => file.webkitRelativePath || file.name;

/** Reads a dropped folder and everything in it, keeping the folder names. */
async function walk(entry: FileSystemEntry, found: Input[]): Promise<void> {
  if (entry.isFile) {
    const file = await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject));
    found.push({ path: entry.fullPath.replace(/^\/+/, ""), file });
  } else if (entry.isDirectory) {
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    for (;;) {
      const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
      if (!batch.length) break;
      for (const child of batch) await walk(child, found);
    }
  }
}

async function makeZip() {
  if (!inputs.length) return;
  reset();
  const controller = new AbortController();
  active = controller;
  const mode = (options.querySelector<HTMLInputElement>("input[name=mode]:checked")?.value ?? "smaller") as ZipRequest["mode"];
  const name = zipFileName(inputs.map((input) => input.path));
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
    const reply = await runTask<ZipReply>(startWorker(), "zip", { inputs, mode } satisfies ZipRequest, {
      signal: controller.signal,
      onProgress(value) { progress.value = value; },
    });
    const seconds = reply.milliseconds / 1000;
    const rate = reply.before >= 1024 * 1024 ? ` (${(reply.before / 1024 / 1024 / seconds).toFixed(0)} MB/s)` : "";
    row.dataset.state = "done";
    line.replaceChildren(
      element("strong", name),
      ` · ${reply.files} ${reply.files === 1 ? "file" : "files"} · ${formatBytes(reply.before)} → ${formatBytes(reply.after)}`
        + `${reply.before ? ` (${sizeChange(reply.before, reply.after)})` : ""} · made in ${seconds < 0.1 ? "under 0.1" : seconds.toFixed(1)} s${rate}`,
    );
    progress.remove();
    if (reply.stored) {
      row.append(element("p", `${reply.stored} ${reply.stored === 1 ? "file was" : "files were"} stored as ${reply.stored === 1 ? "it was" : "they were"} (already compressed, or compressing would not make ${reply.stored === 1 ? "it" : "them"} smaller).`));
    }
    link = URL.createObjectURL(reply.blob);
    const anchor = element("a", `Download ${name}`);
    anchor.className = "download";
    anchor.href = link;
    anchor.download = name;
    row.append(anchor);
  } catch (error) {
    if (controller.signal.aborted) return;
    row.dataset.state = "error";
    line.textContent = error instanceof Error ? error.message : "The ZIP could not be made.";
    progress.remove();
  } finally {
    if (active === controller) active = undefined;
    make.disabled = !inputs.length;
  }
}

picker.addEventListener("change", () => {
  if (picker.files?.length) add(Array.from(picker.files, (file) => ({ path: file.name, file })));
  picker.value = "";
});
folderPicker.addEventListener("change", () => {
  if (folderPicker.files?.length) add(Array.from(folderPicker.files, (file) => ({ path: pathOf(file), file })));
  folderPicker.value = "";
});
pickFolder.addEventListener("click", () => folderPicker.click());
drop.addEventListener("dragover", (event) => {
  if (!event.dataTransfer?.types.includes("Files")) return;
  event.preventDefault();
  drop.dataset.drag = "";
});
drop.addEventListener("dragleave", () => { delete drop.dataset.drag; });
drop.addEventListener("drop", (event) => {
  delete drop.dataset.drag;
  const transfer = event.dataTransfer;
  if (!transfer?.files.length && !transfer?.items.length) return;
  event.preventDefault();
  const entries = Array.from(transfer.items, (item) => item.webkitGetAsEntry?.() ?? null);
  if (entries.some((entry) => entry?.isDirectory)) {
    const found: Input[] = [];
    status.textContent = "Reading the folder…";
    Promise.all(entries.map((entry) => (entry ? walk(entry, found) : undefined)))
      .then(() => add(found))
      .catch(() => { status.textContent = "Some files in the folder could not be read."; });
  } else {
    add(Array.from(transfer.files, (file) => ({ path: file.name, file })));
  }
});
document.addEventListener("paste", (event) => {
  const pasted = Array.from(event.clipboardData?.files ?? []);
  if (!pasted.length) return;
  event.preventDefault();
  add(pasted.map((file) => ({ path: file.name, file })));
});
make.addEventListener("click", () => void makeZip());
clear.addEventListener("click", () => {
  reset();
  inputs = [];
  showChosen();
});
options.addEventListener("change", () => {
  if (!results.hidden && !active) reset();
});
takeFile("/zip-files").then((handed) => {
  if (handed && !inputs.length) add([{ path: handed.name, file: handed }]);
}).catch(() => {
  if (!inputs.length) status.textContent = "Could not check for a file from the homepage. You can add it here.";
});
window.addEventListener("pagehide", (event) => {
  if (!event.persisted) {
    active?.abort();
    stopWorker();
    reset();
  }
});
