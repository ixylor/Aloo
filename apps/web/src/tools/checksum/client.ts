import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { takeFile } from "../../lib/saved-data";
import { formatBytes } from "../../lib/format";
import { compareHash, hashes, sha1Limit, speed, type HashName } from "../../lib/checksum";
import { listenForImages } from "../shared/image-client";
import type { HashReply, HashRequest } from "../../workers/checksum";

interface Entry {
  file: File;
  results: Partial<Record<HashName, string>>;
  row: HTMLElement;
  message: HTMLElement;
  list: HTMLDListElement;
  failed?: string;
}

const results = document.querySelector<HTMLElement>("#hash-results")!;
const status = document.querySelector<HTMLElement>("#hash-status")!;
const options = document.querySelector<HTMLFieldSetElement>("#hash-options")!;
const expected = document.querySelector<HTMLInputElement>("#expected")!;
const verdict = document.querySelector<HTMLElement>("#verdict")!;
const shortName = Object.fromEntries(hashes.map(({ name, label }) => [name, label.replace(/ \(.*/, "")])) as Record<HashName, string>;
let entries: Entry[] = [];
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

function chosen() {
  return hashes.map(({ name }) => name).filter((name) =>
    options.querySelector<HTMLInputElement>(`input[value="${name}"]`)!.checked);
}

function render(entry: Entry) {
  const wanted = chosen();
  entry.list.replaceChildren(...wanted.flatMap((name) => {
    const value = entry.results[name];
    const term = document.createElement("dt");
    term.textContent = shortName[name];
    const detail = document.createElement("dd");
    if (value === undefined) {
      detail.textContent = name === "sha1" && entry.file.size > sha1Limit ? "Only for files up to 256 MB" : "—";
      return [term, detail];
    }
    const code = document.createElement("code");
    code.textContent = value;
    const copy = document.createElement("button");
    copy.type = "button";
    copy.textContent = "Copy";
    copy.setAttribute("aria-label", `Copy ${shortName[name]} of ${entry.file.name}`);
    copy.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(value);
        copy.textContent = "Copied";
      } catch {
        copy.textContent = "Select and copy";
        getSelection()?.selectAllChildren(code);
      }
      setTimeout(() => { copy.textContent = "Copy"; }, 2000);
    });
    detail.append(code, copy);
    return [term, detail];
  }));
}

function compare() {
  if (!expected.value.trim()) {
    verdict.textContent = "";
    delete verdict.dataset.state;
    return;
  }
  const done = entries.filter((entry) => !entry.failed);
  const checks = done.map((entry) => ({ entry, ...compareHash(expected.value, entry.results) }));
  const first = checks[0];
  let state = "";
  let text: string;
  if (!first) text = "Add a file to compare.";
  else if (first.state === "unknown") text = "This does not look like a CRC32, SHA-1, SHA-256, or SHA-512 value.";
  else if (checks.some((check) => check.state === "match")) {
    const matched = checks.filter((check) => check.state === "match").map((check) => check.entry.file.name);
    state = "match";
    text = `Match${done.length > 1 ? ": " + matched.join(", ") : ""} (${shortName[first.name]})`;
  } else if (checks.some((check) => check.state === "missing")) {
    text = `Making the ${shortName[first.name]} checksum to compare…`;
    if (first.name === "sha1" && done.every((entry) => entry.file.size > sha1Limit)) {
      text = "SHA-1 can only be made for files up to 256 MB.";
    } else {
      const box = options.querySelector<HTMLInputElement>(`input[value="${first.name}"]`)!;
      if (!box.checked) {
        box.checked = true;
        void process();
      }
    }
  } else {
    state = "different";
    text = `Does not match${done.length > 1 ? " any file" : ""} (${shortName[first.name]})`;
  }
  verdict.textContent = text;
  if (state) verdict.dataset.state = state;
  else delete verdict.dataset.state;
}

/** Makes every chosen checksum that is still missing, one file at a time. */
async function process() {
  active?.abort();
  const controller = new AbortController();
  active = controller;
  const { signal } = controller;
  for (const entry of entries) render(entry);
  for (const entry of entries) {
    const missing = chosen().filter((name) => entry.results[name] === undefined && !(name === "sha1" && entry.file.size > sha1Limit));
    if (!missing.length || entry.failed) continue;
    const progress = document.createElement("progress");
    progress.setAttribute("aria-label", `Checking ${entry.file.name}`);
    progress.max = 1;
    const note = document.createElement("small");
    entry.row.append(progress, note);
    delete entry.row.dataset.state;
    const started = performance.now();
    try {
      const reply = await runTask<HashReply>(startWorker(), "hash", { file: entry.file, algorithms: missing } satisfies HashRequest, {
        signal,
        onProgress(value) {
          progress.value = value;
          const rate = speed(value * entry.file.size, performance.now() - started);
          note.textContent = ` ${Math.floor(value * 100)}% · ${rate.toFixed(0)} MB/s`;
        },
      });
      Object.assign(entry.results, reply.results);
      entry.row.dataset.state = "done";
      const seconds = reply.milliseconds / 1000;
      entry.message.textContent = `${entry.file.name} · ${formatBytes(entry.file.size)} · checked in ${seconds < 0.1 ? "under 0.1" : seconds.toFixed(seconds < 10 ? 1 : 0)} s`
        + (entry.file.size >= 1024 * 1024 ? ` (${speed(entry.file.size, reply.milliseconds).toFixed(0)} MB/s)` : "");
    } catch (error) {
      if (signal.aborted) return;
      entry.failed = error instanceof Error ? error.message : "Could not read this file.";
      entry.row.dataset.state = "error";
      entry.message.textContent = `${entry.file.name} — ${entry.failed}`;
    } finally {
      progress.remove();
      note.remove();
    }
    render(entry);
    compare();
  }
  if (active === controller) active = undefined;
  compare();
}

function add(selection: FileList | File[]) {
  active?.abort();
  stopWorker();
  status.textContent = "";
  entries = Array.from(selection, (file) => {
    const row = document.createElement("article");
    row.className = "result";
    const message = document.createElement("p");
    message.textContent = `${file.name} · ${formatBytes(file.size)}`;
    const list = document.createElement("dl");
    row.append(message, list);
    return { file, results: {}, row, message, list };
  });
  results.replaceChildren(...entries.map((entry) => entry.row));
  results.hidden = !entries.length;
  void process();
}

listenForImages(add, () => true);
options.addEventListener("change", () => void process());
expected.addEventListener("input", compare);
takeFile("/checksum").then((file) => {
  if (file && !entries.length) add([file]);
}).catch(() => {
  if (!entries.length) status.textContent = "Could not check for a file from the homepage. You can add it here.";
});
window.addEventListener("pagehide", (event) => {
  if (!event.persisted) {
    active?.abort();
    stopWorker();
  }
});
