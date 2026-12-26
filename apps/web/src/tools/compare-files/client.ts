import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { takeFile } from "../../lib/saved-data";
import { formatBytes } from "../../lib/format";
import { speed } from "../../lib/checksum";
import { bytesText, excerptCells, hexOffset, sizeNote, verdict } from "../../lib/compare-files";
import type { CompareReply, CompareRequest } from "../../workers/compare-files";

const results = document.querySelector<HTMLElement>("#compare-results")!;
const status = document.querySelector<HTMLElement>("#compare-status")!;
const options = document.querySelector<HTMLFieldSetElement>("#compare-options")!;
const slots = Array.from(document.querySelectorAll<HTMLLabelElement>(".slots .drop"));
const files: (File | undefined)[] = [undefined, undefined];
let worker: Worker | undefined;
let active: AbortController | undefined;

function startWorker() {
  if (!worker) {
    worker = new Worker(new URL("../../workers/compare-files.ts", import.meta.url), { type: "module" });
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

const option = (name: string) => options.querySelector<HTMLInputElement>(`input[name=${name}]`)!.checked;

function hexRow(cells: ReturnType<typeof excerptCells>[0]) {
  const code = element("code");
  cells.forEach((cell, i) => {
    if (i) code.append(" ");
    code.append(cell.differs ? element("mark", cell.text) : cell.text);
  });
  return code;
}

function show(reply: CompareReply, names: [string, string]) {
  const row = element("article");
  row.className = "result";
  row.dataset.state = reply.firstDiff < 0 ? "done" : "warn";
  const headline = element("p");
  headline.append(element("strong", verdict(reply)));
  row.append(headline, element("p", sizeNote(reply)));
  if (reply.diffCount === null) {
    row.append(element("p", "Counting stopped at the first difference. Untick “Stop at first difference” to count every byte that differs."));
  }
  const list = element("dl");
  list.append(element("dt", "First file"), element("dd", `${names[0]} · ${formatBytes(reply.firstSize)}`));
  list.append(element("dt", "Second file"), element("dd", `${names[1]} · ${formatBytes(reply.secondSize)}`));
  row.append(list);
  if (reply.excerpt) {
    const { start } = reply.excerpt;
    const [first, second] = excerptCells(reply.excerpt);
    row.append(element("p", `Bytes from byte ${start.toLocaleString("en-US")} (${hexOffset(start)}), differences marked:`));
    const bytes = element("dl");
    const term = (text: string) => element("dt", text);
    const detail = (code: HTMLElement) => { const dd = element("dd"); dd.append(code); return dd; };
    bytes.append(term("First file"), detail(hexRow(first)), term("Second file"), detail(hexRow(second)));
    row.append(bytes);
  }
  if (reply.sha256) {
    const sums = element("dl");
    for (const [index, value] of reply.sha256.entries()) {
      const dd = element("dd");
      dd.append(element("code", value));
      sums.append(element("dt", `SHA-256 of the ${index ? "second" : "first"} file`), dd);
    }
    row.append(sums);
  }
  const seconds = reply.milliseconds / 1000;
  const total = reply.firstSize + reply.secondSize;
  row.append(element("small", `Checked in ${seconds < 0.1 ? "under 0.1" : seconds.toFixed(seconds < 10 ? 1 : 0)} s`
    + (total >= 1024 * 1024 ? ` (${speed(total, reply.milliseconds).toFixed(0)} MB/s)` : "")));
  results.replaceChildren(row);
  results.hidden = false;
}

async function compare() {
  active?.abort();
  const [first, second] = files;
  if (!first || !second) {
    results.hidden = true;
    results.replaceChildren();
    status.textContent = first || second ? `Now add the ${first ? "second" : "first"} file.` : "";
    return;
  }
  const controller = new AbortController();
  active = controller;
  const { signal } = controller;
  const progress = element("progress");
  progress.max = 1;
  progress.value = 0;
  progress.setAttribute("aria-label", "Comparing the files");
  const note = element("small");
  status.replaceChildren("Comparing… ", progress, note);
  const started = performance.now();
  try {
    const request: CompareRequest = { first, second, stopAtFirst: option("stop"), checksums: option("checksums") };
    const reply = await runTask<CompareReply>(startWorker(), "compare", request, {
      signal,
      onProgress(value) {
        progress.value = value;
        const read = value * (request.checksums ? first.size + second.size : 2 * Math.min(first.size, second.size));
        note.textContent = ` ${Math.floor(value * 100)}% · ${speed(read, performance.now() - started).toFixed(0)} MB/s`;
      },
    });
    status.textContent = "";
    show(reply, [first.name, second.name]);
  } catch (error) {
    if (signal.aborted) return;
    stopWorker();
    status.textContent = "";
    const row = element("article", error instanceof Error ? error.message : "Could not read one of the files.");
    row.className = "result";
    row.dataset.state = "error";
    results.replaceChildren(row);
    results.hidden = false;
  } finally {
    if (active === controller) active = undefined;
  }
}

function choose(index: number, file: File) {
  files[index] = file;
  const slot = slots[index];
  slot.dataset.chosen = "";
  slot.querySelector("small")!.textContent = `${file.name} · ${formatBytes(file.size)} (${bytesText(file.size)})`;
  void compare();
}

slots.forEach((slot, index) => {
  const picker = slot.querySelector<HTMLInputElement>("input")!;
  picker.addEventListener("change", () => {
    const file = picker.files?.[0];
    if (file) choose(index, file);
    picker.value = "";
  });
  slot.addEventListener("dragover", (event) => {
    if (!event.dataTransfer?.types.includes("Files")) return;
    event.preventDefault();
    slot.dataset.drag = "";
  });
  slot.addEventListener("dragleave", () => { delete slot.dataset.drag; });
  slot.addEventListener("drop", (event) => {
    delete slot.dataset.drag;
    const dropped = event.dataTransfer?.files;
    if (!dropped?.length) return;
    event.preventDefault();
    choose(index, dropped[0]);
    // Two files dropped on one area: the second goes in the other slot.
    if (dropped.length > 1) choose(1 - index, dropped[1]);
  });
});

document.addEventListener("paste", (event) => {
  const pasted = Array.from(event.clipboardData?.files ?? []);
  if (!pasted.length) return;
  event.preventDefault();
  for (const file of pasted.slice(0, 2)) choose(files[0] ? 1 : 0, file);
});
options.addEventListener("change", () => void compare());
takeFile("/compare-files").then((file) => {
  if (file && !files[0]) choose(0, file);
}).catch(() => {
  if (!files[0]) status.textContent = "Could not check for a file from the homepage. You can add it here.";
});
window.addEventListener("pagehide", (event) => {
  if (!event.persisted) {
    active?.abort();
    stopWorker();
  }
});
