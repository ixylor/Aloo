import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { takeFile } from "../../lib/saved-data";
import { save } from "../../lib/save";
import type { TextEncoding } from "../../lib/table-files";
import { listenForImages } from "../shared/image-client";
import { photoWorker } from "../shared/photo-worker";
import type { LineEnds, TextSave } from "./worker";

const options = document.querySelector<HTMLFieldSetElement>("#encoding-options")!;
const readEncoding = document.querySelector<HTMLSelectElement>("#read-encoding")!;
const saveEncoding = document.querySelector<HTMLSelectElement>("#save-encoding")!;
const lineEnds = document.querySelector<HTMLSelectElement>("#line-ends")!;
const status = document.querySelector<HTMLElement>("#encoding-status")!;
const errorBox = document.querySelector<HTMLElement>("#encoding-error")!;
const result = document.querySelector<HTMLElement>("#encoding-result")!;
const preview = document.querySelector<HTMLElement>("[data-text-preview]")!;
const limit = document.querySelector<HTMLElement>("#encoding-preview-limit")!;
const download = document.querySelector<HTMLAnchorElement>("#encoding-download")!;
const worker = photoWorker(() => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }));

let source: File | undefined;
let opening: AbortController | undefined;
let reading: AbortController | undefined;
let saving: AbortController | undefined;

function showError(error: unknown) {
  errorBox.textContent = error instanceof Error ? error.message : "Could not work with this text file.";
  errorBox.hidden = false;
}

async function read() {
  if (!opening || options.disabled) return;
  reading?.abort();
  saving?.abort();
  const { signal } = reading = new AbortController();
  errorBox.hidden = result.hidden = true;
  status.textContent = "Reading the text…";
  try {
    const view = await runTask<{ preview: string; truncated: boolean; encoding: string; guessed: boolean }>(
      worker.start(), "read", readEncoding.value, { signal },
    );
    preview.textContent = view.preview;
    limit.hidden = !view.truncated;
    status.textContent = view.guessed
      ? "Read as Windows Western (windows-1252). Try another choice if the letters look wrong."
      : `Read as ${view.encoding}.`;
    result.hidden = false;
  } catch (error) {
    if (!signal.aborted) {
      status.textContent = "";
      showError(error);
    }
  }
}

async function open(file: File) {
  source = file;
  opening?.abort();
  reading?.abort();
  saving?.abort();
  worker.stop();
  const { signal } = opening = new AbortController();
  errorBox.hidden = result.hidden = options.disabled = true;
  preview.textContent = "";
  status.textContent = `Opening ${file.name}…`;
  try {
    await runTask(worker.start(), "open", file, { signal });
    options.disabled = false;
    await read();
  } catch (error) {
    if (!signal.aborted) {
      status.textContent = "";
      showError(error);
    }
  }
}

download.addEventListener("click", async (event) => {
  event.preventDefault();
  if (!source || result.hidden || saving) return;
  const file = source;
  const controller = saving = new AbortController();
  const { signal } = controller;
  const encoding = saveEncoding.value as TextEncoding;
  const request: TextSave = { encoding, lines: lineEnds.value as LineEnds };
  errorBox.hidden = true;
  download.textContent = "Preparing download…";
  try {
    const blob = await runTask<Blob>(worker.start(), "save", request, { signal });
    const dot = file.name.lastIndexOf(".");
    const stem = dot > 0 ? file.name.slice(0, dot) : file.name;
    const ext = dot > 0 ? file.name.slice(dot) : ".txt";
    save(blob, `${stem}-${encoding === "utf-16le" ? "utf-16" : "utf-8"}${ext}`);
  } catch (error) {
    if (!signal.aborted) showError(error);
  } finally {
    if (saving === controller) {
      saving = undefined;
      download.textContent = "Download";
    }
  }
});

readEncoding.addEventListener("change", read);
listenForImages(([file]) => { if (file) void open(file); }, (file) => file.type.startsWith("text/"));
takeFile("/text-encoding").then((file) => { if (file && !source) void open(file); }).catch(() => {});
window.addEventListener("pagehide", (event) => {
  if (event.persisted) return;
  opening?.abort();
  reading?.abort();
  saving?.abort();
  worker.stop();
});
