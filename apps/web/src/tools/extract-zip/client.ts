import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { takeFile } from "../../lib/saved-data";
import { formatBytes } from "../../lib/format";
import { downloadNames, treeRows } from "../../lib/zip";
import { listenForImages } from "../shared/image-client";
import type { EntrySummary, ExtractedFile, ExtractReply, ExtractRequest, ListReply, ListRequest } from "../../workers/archive";

/** Rows drawn at most; "Download all" still takes out every file. */
const shownRows = 2000;
const passwordMessage = "This ZIP is password-protected; Alloo can't open those yet.";
/** A saved file's link is released this long after its download starts, freeing its memory. */
const releaseAfter = 10_000;

const status = document.querySelector<HTMLElement>("#zip-status")!;
const results = document.querySelector<HTMLElement>("#zip-results")!;
const summary = document.querySelector<HTMLElement>("#zip-summary")!;
const list = document.querySelector<HTMLUListElement>("#zip-list")!;
const more = document.querySelector<HTMLElement>("#zip-more")!;
const message = document.querySelector<HTMLElement>("#zip-message")!;
const progress = document.querySelector<HTMLProgressElement>("#zip-progress")!;
const selectAll = document.querySelector<HTMLInputElement>("#select-all")!;
const downloadSelected = document.querySelector<HTMLButtonElement>("#download-selected")!;
const downloadAll = document.querySelector<HTMLButtonElement>("#download-all")!;

let worker: Worker | undefined;
let archive: File | undefined;
let entries: EntrySummary[] = [];
let active: AbortController | undefined;
let links: string[] = [];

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

function revokeLinks() {
  for (const url of links) URL.revokeObjectURL(url);
  links = [];
}

function showMessage(state: "done" | "error" | "", headline: string, lines: string[] = []) {
  if (!headline) {
    message.replaceChildren();
    return;
  }
  const box = element("article");
  box.className = "result";
  if (state) box.dataset.state = state;
  box.append(element("p", headline));
  if (lines.length) {
    const items = element("ul");
    items.append(...lines.map((line) => element("li", line)));
    box.append(items);
  }
  message.replaceChildren(box);
}

/** Why an entry can't be taken out, or "". */
function problem(entry: EntrySummary) {
  if (entry.encrypted) return "password-protected";
  if (entry.unsupported) return "packed in a way Alloo doesn't support yet";
  if (entry.link) return "a link, skipped for safety";
  if (entry.damaged) return "damaged";
  return "";
}

function checkboxes() {
  return [...list.querySelectorAll<HTMLInputElement>("input[type=checkbox]")];
}

function updateSelection() {
  const boxes = checkboxes();
  const chosen = boxes.filter((box) => box.checked).length;
  downloadSelected.disabled = chosen === 0;
  downloadSelected.textContent = chosen ? `Download selected (${chosen})` : "Download selected";
  selectAll.checked = chosen > 0 && chosen === boxes.length;
  selectAll.indeterminate = chosen > 0 && chosen < boxes.length;
}

function render(file: File, zip64: boolean) {
  const files = entries.filter((entry) => !entry.directory);
  const total = files.reduce((sum, entry) => sum + entry.size, 0);
  const rows = treeRows(entries);
  const folders = rows.filter((row) => row.folder).length;
  summary.replaceChildren(
    element("strong", file.name),
    ` · ${files.length} ${files.length === 1 ? "file" : "files"}${folders ? ` in ${folders} ${folders === 1 ? "folder" : "folders"}` : ""}`
      + ` · ${formatBytes(total)} when extracted (the ZIP is ${formatBytes(file.size)})${zip64 ? " · large-archive format" : ""}`,
  );
  const items = rows.slice(0, shownRows).map((row) => {
    const item = element("li");
    item.style.setProperty("--depth", String(row.depth));
    if (row.folder) {
      item.append(element("span", row.label + "/"), element("small", formatBytes(row.size)));
      item.firstElementChild!.className = "folder";
      return item;
    }
    const entry = entries[row.index!];
    const why = problem(entry);
    const label = element("label");
    const box = element("input");
    box.type = "checkbox";
    box.dataset.index = String(entry.index);
    box.disabled = Boolean(why);
    box.setAttribute("aria-label", `Select ${entry.name}`);
    label.append(box, " " + row.label);
    if (entry.renamed) label.append(" ", element("small", "(name made safe)"));
    if (entry.duplicate) label.append(" ", element("small", "(same name as another file)"));
    if (why) label.append(" ", element("small", `(${why})`));
    const save = element("button", "Download");
    save.type = "button";
    save.disabled = Boolean(why);
    save.setAttribute("aria-label", `Download ${entry.name}`);
    save.addEventListener("click", () => void extract([entry.index]));
    item.append(label, element("small", formatBytes(entry.size)), save);
    return item;
  });
  list.replaceChildren(...items);
  more.hidden = rows.length <= shownRows;
  more.textContent = `Showing the first ${shownRows.toLocaleString()} of ${rows.length.toLocaleString()} rows. Download all takes out every file.`;
  downloadAll.disabled = !files.some((entry) => !problem(entry));
  updateSelection();
  results.hidden = false;
  const locked = files.filter((entry) => entry.encrypted).length;
  if (locked && locked === files.length) showMessage("error", passwordMessage);
  else if (locked) showMessage("", `${locked} of the files are password-protected; Alloo can't open those yet. The others can be downloaded.`);
  else showMessage("", "");
}

/** Starts the download of one extracted file, and lets go of it once the download has it. */
function save(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  links.push(url);
  const anchor = element("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  setTimeout(() => {
    URL.revokeObjectURL(url);
    links = links.filter((link) => link !== url);
  }, releaseAfter);
}

async function extract(indexes: number[]) {
  if (!archive || !indexes.length) return;
  active?.abort();
  const controller = new AbortController();
  active = controller;
  progress.hidden = false;
  progress.value = 0;
  showMessage("", indexes.length === 1 ? `Taking out ${entries[indexes[0]].name}…` : `Taking out ${indexes.length} files…`);
  const started = performance.now();
  // Download names are worked out for all chosen files up front, as files arrive one by one.
  const names = new Map(downloadNames(indexes.map((index) => entries[index].name)).map((name, i) => [indexes[i], name]));
  const failed: { name: string; error: string }[] = [];
  let done = 0, bytes = 0, received = 0;
  try {
    // Each file arrives as soon as it is taken out; its download starts before the next one.
    await runTask<ExtractReply>(startWorker(), "extract", { file: archive, indexes } satisfies ExtractRequest, {
      signal: controller.signal,
      onProgress(value) { progress.value = value; },
      async onEvent(value) {
        const item = value as ExtractedFile;
        if (controller.signal.aborted) return;
        if ("error" in item) {
          failed.push({ name: item.name, error: item.error });
          return;
        }
        if (received++ && indexes.length > 1) await new Promise((resolve) => setTimeout(resolve, 400));
        save(item.blob, names.get(item.index) ?? item.name);
        done++;
        bytes += item.blob.size;
      },
    });
    const seconds = (performance.now() - started) / 1000;
    const total = done + failed.length;
    if (failed.length) {
      const reasons = failed.map((item) => `${item.name} — ${item.error}`);
      const headline = failed.length === total
        ? (failed.length === 1 ? failed[0].error : `None of the ${failed.length} files could be taken out.`)
        : `${done} ${done === 1 ? "file was" : "files were"} saved; ${failed.length} could not be taken out.`;
      showMessage("error", headline, failed.length === 1 && failed.length === total ? [] : reasons);
    } else {
      const rate = bytes >= 1024 * 1024 && seconds > 0 ? ` (${(bytes / 1024 / 1024 / seconds).toFixed(0)} MB/s)` : "";
      showMessage("done", `${done} ${done === 1 ? "file" : "files"} saved · ${formatBytes(bytes)} · took ${seconds < 0.1 ? "under 0.1" : seconds.toFixed(1)} s${rate}`);
    }
  } catch (error) {
    if (controller.signal.aborted) return;
    const reason = error instanceof Error ? error.message : "The files could not be taken out.";
    const lines = done ? [`${done} ${done === 1 ? "file was" : "files were"} saved before Alloo stopped.`] : [];
    showMessage("error", reason, [...lines, ...failed.map((item) => `${item.name} — ${item.error}`)]);
  } finally {
    if (active === controller) {
      active = undefined;
      progress.hidden = true;
    }
  }
}

async function open(file: File) {
  active?.abort();
  revokeLinks();
  archive = file;
  entries = [];
  results.hidden = true;
  status.textContent = `Reading ${file.name}…`;
  try {
    const reply = await runTask<ListReply>(startWorker(), "list", { file } satisfies ListRequest);
    if (archive !== file) return;
    entries = reply.entries;
    status.textContent = "";
    if (!entries.length) {
      status.textContent = "This ZIP is empty.";
      return;
    }
    render(file, reply.zip64);
  } catch (error) {
    if (archive !== file) return;
    archive = undefined;
    status.textContent = error instanceof Error ? error.message : "This ZIP could not be read.";
  }
}

selectAll.addEventListener("change", () => {
  for (const box of checkboxes()) if (!box.disabled) box.checked = selectAll.checked;
  updateSelection();
});
list.addEventListener("change", updateSelection);
downloadSelected.addEventListener("click", () =>
  void extract(checkboxes().filter((box) => box.checked).map((box) => Number(box.dataset.index))));
downloadAll.addEventListener("click", () =>
  void extract(entries.filter((entry) => !entry.directory && !problem(entry)).map((entry) => entry.index)));

listenForImages((files) => { if (files[0]) void open(files[0]); }, (file) => /\.zip$/i.test(file.name) || file.type.includes("zip"));
takeFile("/extract-zip").then((handed) => {
  if (handed && !archive) void open(handed);
}).catch(() => {
  if (!archive) status.textContent = "Could not check for a file from the homepage. You can add it here.";
});
window.addEventListener("pagehide", (event) => {
  if (!event.persisted) {
    active?.abort();
    stopWorker();
    revokeLinks();
  }
});
