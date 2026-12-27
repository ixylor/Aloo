import { outputFiles } from "../shared/output-file";
import { setAction } from "../shared/file-steps";
import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { takeFile } from "../../lib/saved-data";
import { formatBytes } from "../../lib/format";
import { orderParts } from "../../lib/split-file";
import { listenForImages } from "../shared/image-client";
import type { HashReply, HashRequest } from "../../workers/checksum";

const status = document.querySelector<HTMLElement>("#join-status")!;
const results = document.querySelector<HTMLElement>("#join-results")!;
const checksum = document.querySelector<HTMLInputElement>("#join-options input[name=checksum]")!;

let added: File[] = [];
let link: string | undefined;
let worker: Worker | undefined;
let active: AbortController | undefined;

function startWorker() {
  if (!worker) {
    worker = new Worker(new URL("../../workers/checksum.ts", import.meta.url), { type: "module" });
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

function startOver() {
  added = [];
  refresh();
}

function startOverButton() {
  const button = element("button", "Start over");
  button.type = "button";
  button.addEventListener("click", startOver);
  return button;
}

async function hash(joined: File, row: HTMLElement, signal: AbortSignal) {
  const line = element("p", "Making the SHA-256 checksum… ");
  const progress = element("progress");
  progress.max = 1;
  progress.value = 0;
  progress.setAttribute("aria-label", "Making the checksum");
  line.append(progress);
  row.append(line);
  try {
    const reply = await runTask<HashReply>(startWorker(), "hash", { file: joined, algorithms: ["sha256"] } satisfies HashRequest, {
      signal,
      onProgress(value) { progress.value = value; },
    });
    line.replaceChildren("SHA-256: ", element("code", reply.results.sha256 ?? ""));
  } catch (error) {
    if (signal.aborted) return;
    stopWorker();
    line.textContent = error instanceof Error ? `Could not make the checksum: ${error.message}` : "Could not make the checksum.";
  }
}

function refresh() {
  active?.abort();
  stopWorker();
  if (link) URL.revokeObjectURL(link);
  link = undefined;
  status.textContent = "";
  results.hidden = true;
  results.replaceChildren();
  setAction();
  if (!added.length) return;
  const plan = orderParts(added);
  const row = element("article");
  row.className = "result";
  results.replaceChildren(row);
  results.hidden = false;
  if ("problem" in plan) {
    row.dataset.state = "error";
    row.append(element("p", plan.problem), startOverButton());
    return;
  }
  results.hidden = true;
  setAction((signal) => join(plan, signal));
}

async function join(plan: Exclude<ReturnType<typeof orderParts<File>>, { problem: string }>, signal: AbortSignal) {
  active = new AbortController();
  const controller = active;
  signal.addEventListener("abort", () => {
    controller.abort();
    stopWorker();
    if (link) URL.revokeObjectURL(link);
    link = undefined;
    results.hidden = true;
    results.replaceChildren();
  }, { once: true });
  const row = element("article");
  row.className = "result";
  results.replaceChildren(row);
  results.hidden = false;
  // A file made of the parts themselves: the browser reads each part from disk as it saves.
  const joined = new File(plan.parts, plan.name, { type: "application/octet-stream" });
  link = URL.createObjectURL(joined);
  row.dataset.state = "done";
  const headline = element("p");
  headline.append(element("strong", `${plan.parts.length} parts joined into ${plan.name}`), ` · ${formatBytes(joined.size)}`);
  const order = element("ol");
  for (const part of plan.parts) order.append(element("li", `${part.name} · ${formatBytes(part.size)}`));
  const anchor = element("a", `Download ${plan.name}`);
  anchor.className = "download";
  anchor.href = link;
  anchor.download = plan.name;
  outputFiles.set(anchor, joined);
  row.append(headline, anchor, element("p", "In this order:"), order,
    element("p", "If the file had more parts after the last one here, add them too."), startOverButton());
  try {
    if (checksum.checked) await hash(joined, row, controller.signal);
  } finally {
    if (active === controller) active = undefined;
  }
}

/** Parts can be added a few at a time; the same file added again replaces the earlier copy. */
function add(files: FileList | File[]) {
  for (const file of Array.from(files)) {
    added = added.filter((old) => !(old.name === file.name && old.size === file.size));
    added.push(file);
  }
  refresh();
}

checksum.addEventListener("change", refresh);
listenForImages(add, () => true);
takeFile("/join-files").then((handed) => {
  if (handed && !added.length) add([handed]);
}).catch(() => {
  if (!added.length) status.textContent = "Could not check for a file from the homepage. You can add it here.";
});
window.addEventListener("pagehide", (event) => {
  if (!event.persisted) {
    active?.abort();
    stopWorker();
    if (link) URL.revokeObjectURL(link);
  }
});
