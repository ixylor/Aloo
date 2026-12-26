import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { takeFile } from "../../lib/saved-data";
import { formatBytes } from "../../lib/format";
import { hexBytes, judgeName } from "../../lib/file-type";
import { listenForImages } from "../shared/image-client";
import type { DetectReply, DetectRequest } from "../../workers/file-type";

const results = document.querySelector<HTMLElement>("#type-results")!;
const status = document.querySelector<HTMLElement>("#type-status")!;
let worker: Worker | undefined;
let active: AbortController | undefined;
let links: string[] = [];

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

function element<K extends keyof HTMLElementTagNameMap>(tag: K, text = "") {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

function details(rows: [string, string][]) {
  const list = element("dl");
  for (const [term, value] of rows) list.append(element("dt", term), element("dd", value));
  return list;
}

function show(row: HTMLElement, file: File, reply: DetectReply) {
  const { type, first } = reply;
  const verdict = judgeName(file.name, type);
  const heading = element("h2", file.name);
  row.replaceChildren(heading);
  if (!file.size) {
    delete row.dataset.state;
    row.append(element("p", "This file is empty: it has no bytes inside, so there is nothing to recognise."));
    return;
  }
  if (!type) {
    delete row.dataset.state;
    row.append(element("p", verdict.message), element("p", verdict.hint),
      details([["First 16 bytes", hexBytes(first)], ["Size", formatBytes(file.size)]]));
    return;
  }
  row.dataset.state = verdict.state === "match" ? "done" : verdict.state === "other" ? "" : "warn";
  if (!row.dataset.state) delete row.dataset.state;
  const summary = element("p");
  summary.append(element("strong", type.label), verdict.state === "match" ? " — the name fits." : "");
  row.append(summary);
  if (verdict.message) row.append(element("p", verdict.message));
  if (verdict.hint) row.append(element("p", verdict.hint));
  row.append(details([
    ["Type", type.label],
    ["Usual extension", type.ext === "cfb" ? ".doc, .xls or .ppt" : "." + type.ext],
    ["MIME type", type.mime],
    ["Size", formatBytes(file.size)],
  ]));
  if (verdict.rename && verdict.state !== "match") {
    // The same file under a new name: the browser reads it from disk again, nothing is copied.
    const url = URL.createObjectURL(file);
    links.push(url);
    const link = element("a", "Download with the right name");
    link.className = "download";
    link.href = url;
    link.download = verdict.rename;
    link.setAttribute("aria-label", `Download ${file.name} as ${verdict.rename}`);
    row.append(element("p", `New name: ${verdict.rename}`), link);
  }
}

async function add(selection: FileList | File[]) {
  active?.abort();
  const controller = new AbortController();
  active = controller;
  for (const url of links) URL.revokeObjectURL(url);
  links = [];
  status.textContent = "";
  const files = Array.from(selection);
  const rows = files.map((file) => {
    const row = element("article");
    row.className = "result";
    row.append(element("h2", file.name), element("p", `Checking… · ${formatBytes(file.size)}`));
    return row;
  });
  results.replaceChildren(...rows);
  results.hidden = !rows.length;
  for (const [index, file] of files.entries()) {
    try {
      const reply = await runTask<DetectReply>(startWorker(), "detect", { file } satisfies DetectRequest, { signal: controller.signal });
      show(rows[index], file, reply);
    } catch (error) {
      if (controller.signal.aborted) return;
      rows[index].dataset.state = "error";
      rows[index].replaceChildren(element("h2", file.name),
        element("p", error instanceof Error ? error.message : "Could not read this file."));
    }
  }
  if (files.length > 1) {
    const odd = rows.filter((row) => row.dataset.state === "warn").length;
    status.textContent = odd ? `${odd} of ${files.length} files have a name that doesn't fit.` : `Checked ${files.length} files.`;
  }
}

listenForImages((files) => void add(files), () => true);
takeFile("/file-type-detector").then((file) => {
  if (file && results.hidden) void add([file]);
}).catch(() => {
  if (results.hidden) status.textContent = "Could not check for a file from the homepage. You can add it here.";
});
window.addEventListener("pagehide", (event) => {
  if (!event.persisted) {
    active?.abort();
    stopWorker();
  }
});
