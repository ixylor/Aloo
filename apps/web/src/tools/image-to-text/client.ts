import { outputFiles } from "../shared/output-file";
import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { formatBytes } from "../../lib/format";
import { isOcrLanguage, ocrFileName, type OcrLanguage } from "../../lib/ocr";
import { downloadNotice, languageFilesReady } from "../../lib/ocr-download";
import { takeFile } from "../../lib/saved-data";
import { listenForImages } from "../shared/image-client";
import type { DownloadEvent, ReadReply, ReadRequest } from "./worker";

const $ = <T extends Element>(selector: string) => document.querySelector<T>(selector)!;
const info = $<HTMLElement>("#image-file");
const languageSelect = $<HTMLSelectElement>("#image-text-language");
const notice = $<HTMLElement>("#image-text-notice");
const go = $<HTMLButtonElement>("#image-text-go");
const status = $<HTMLElement>("#image-text-status");
const result = $<HTMLElement>("#image-text-result");
const output = $<HTMLTextAreaElement>("#image-text-output");
const copy = $<HTMLButtonElement>("#image-text-copy");
const download = $<HTMLAnchorElement>("#image-text-download");

let worker: Worker | undefined;
let active: AbortController | undefined;
let chosen: File | undefined;
let link = "";

function textWorker() {
  if (!worker) {
    worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    worker.addEventListener("error", stopWorker, { once: true });
    worker.addEventListener("messageerror", stopWorker, { once: true });
  }
  return worker;
}

function stopWorker() {
  active?.abort();
  active = undefined;
  worker?.terminate();
  worker = undefined;
}

const language = (): OcrLanguage => isOcrLanguage(languageSelect.value) ? languageSelect.value : "eng";

async function showNotice() {
  const picked = language();
  notice.textContent = (await languageFilesReady(picked)) ? "" : downloadNotice(picked);
}

function setDownload() {
  if (link) URL.revokeObjectURL(link);
  link = "";
  if (!chosen || !output.value) {
    download.hidden = true;
    return;
  }
  const blob = new Blob([output.value], { type: "text/plain;charset=utf-8" });
    link = URL.createObjectURL(blob);
  download.href = link;
  download.download = ocrFileName(chosen.name, "txt");
    outputFiles.set(download, blob);
  download.textContent = `Download ${download.download}`;
  download.hidden = false;
}

function fail(message: string) {
  status.classList.add("result");
  status.dataset.state = "error";
  status.textContent = message;
}

function choose(file: File) {
  active?.abort();
  chosen = file;
  info.hidden = false;
  info.replaceChildren(Object.assign(document.createElement("strong"), { textContent: file.name }), ` · ${formatBytes(file.size)}`);
  result.hidden = true;
  output.value = "";
  status.textContent = "";
  status.removeAttribute("data-state");
  status.classList.remove("result");
  go.disabled = false;
}

async function read() {
  if (!chosen || active) return;
  const controller = new AbortController();
  active = controller;
  go.disabled = true;
  status.removeAttribute("data-state");
  status.classList.remove("result");
  status.textContent = `Reading ${chosen.name}…`;
  let downloaded = 0;
  try {
    const reply = await runTask<ReadReply>(textWorker(), "read", { file: chosen, language: language() } satisfies ReadRequest, {
      signal: controller.signal,
      onEvent: (value) => {
        downloaded += (value as DownloadEvent).bytes;
        status.textContent = `Getting the language files… ${formatBytes(downloaded)}`;
      },
    });
    output.value = reply.text.replace(/\s+$/u, "") + (reply.text.trim() ? "\n" : "");
    result.hidden = false;
    setDownload();
    status.textContent = reply.words
      ? `Found ${reply.words.toLocaleString("en-IN")} words in ${(reply.milliseconds / 1000).toFixed(1)} s. Check the text before you use it.`
      : "No text was found. Check the language, or try a sharper, straighter picture.";
    void showNotice();
  } catch (error) {
    if (controller.signal.aborted) return;
    fail(error instanceof Error && error.message ? error.message : "The text in this picture could not be read.");
  } finally {
    if (active === controller) active = undefined;
    go.disabled = !chosen;
  }
}

listenForImages((files) => { if (files[0]) choose(files[0]); });
takeFile("/image-to-text").then((handed) => { if (handed && !chosen) choose(handed); }).catch(() => undefined);
go.addEventListener("click", () => void read());
languageSelect.addEventListener("change", () => void showNotice());
output.addEventListener("input", setDownload);
void showNotice();

copy.addEventListener("click", async () => {
  if (!output.value) return;
  try {
    await navigator.clipboard.writeText(output.value);
    copy.textContent = "Copied";
  } catch {
    output.select();
    copy.textContent = document.execCommand("copy") ? "Copied" : "Press Ctrl+C to copy";
  }
  setTimeout(() => { copy.textContent = "Copy text"; }, 2000);
});

window.addEventListener("pagehide", (event) => {
  if (!event.persisted) {
    if (link) URL.revokeObjectURL(link);
    stopWorker();
  }
});
