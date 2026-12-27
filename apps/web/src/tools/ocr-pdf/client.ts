import { outputFiles } from "../shared/output-file";
import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { PdfRenderError } from "../../../../../engines/pdfrender/js/errors";
import { asRenderError } from "../../lib/pdf-render-client";
import { pageCount as pagesLabel } from "../../lib/pdf-pages";
import { formatBytes } from "../../lib/format";
import { isOcrLanguage, ocrFileName, type OcrLanguage } from "../../lib/ocr";
import { downloadNotice, languageFilesReady } from "../../lib/ocr-download";
import { messageOf, seconds } from "../shared/pdf-client";
import { nameAndSize, onePdf } from "../shared/single-pdf";
import type { CountReply, CountRequest, OcrEvent, OcrReply, OcrRequest } from "./worker";

/** Most bytes this page opens: the whole PDF is held in memory. */
const maxBytes = 500 * 1024 ** 2;

const $ = <T extends Element>(selector: string) => document.querySelector<T>(selector)!;
const info = $<HTMLElement>("#pdf-file");
const passwordForm = $<HTMLFormElement>("#ocr-password");
const passwordInput = $<HTMLInputElement>("#ocr-password-input");
const passwordShow = $<HTMLInputElement>("#ocr-password-show");
const options = $<HTMLFieldSetElement>("#ocr-options");
const languageSelect = $<HTMLSelectElement>("#ocr-language");
const skip = $<HTMLInputElement>("#ocr-skip");
const notice = $<HTMLElement>("#ocr-notice");
const go = $<HTMLButtonElement>("#ocr-go");
const stop = $<HTMLButtonElement>("#ocr-stop");
const status = $<HTMLElement>("#ocr-status");
const progress = $<HTMLProgressElement>("#ocr-progress");
const result = $<HTMLElement>("#ocr-result");
const summary = $<HTMLElement>("#ocr-summary");
const download = $<HTMLAnchorElement>("#ocr-download");
const output = $<HTMLTextAreaElement>("#ocr-output");
const copy = $<HTMLButtonElement>("#ocr-copy");

interface Checked { pages: number; locked: boolean }

let worker: Worker | undefined;
let active: AbortController | undefined;
let link = "";
/** The password typed for the chosen PDF; used for its jobs only and dropped with the file. */
let password = "";

function ocrWorker() {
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

async function call<T>(type: string, payload: unknown, more: Parameters<typeof runTask>[3] = {}) {
  try {
    return await runTask<T>(ocrWorker(), type, payload, more);
  } catch (error) {
    throw asRenderError(error);
  }
}

const language = (): OcrLanguage => isOcrLanguage(languageSelect.value) ? languageSelect.value : "eng";
const outputKind = () => (options.querySelector<HTMLInputElement>("input[name=ocr-output]:checked")?.value === "txt" ? "txt" : "pdf");

async function showNotice() {
  const chosen = language();
  notice.textContent = (await languageFilesReady(chosen)) ? "" : downloadNotice(chosen);
}

async function check(file: File): Promise<Checked> {
  if (file.size > maxBytes) throw new Error("This PDF is larger than 500 MB. Split it into smaller PDFs first.");
  try {
    return { pages: (await call<CountReply>("count", { file } satisfies CountRequest)).pages, locked: false };
  } catch (error) {
    if (error instanceof PdfRenderError && error.code === "password-needed") return { pages: 0, locked: true };
    throw error;
  }
}

function clearResult() {
  if (link) URL.revokeObjectURL(link);
  link = "";
  output.value = "";
  result.hidden = true;
  status.removeAttribute("data-state");
  status.classList.remove("result");
}

function fail(message: string) {
  status.classList.add("result");
  status.dataset.state = "error";
  status.textContent = message;
}

function ready() {
  const picked = pdf.current;
  go.disabled = !picked || Boolean(active) || (picked.found.locked && !password);
}

async function start() {
  const chosen = pdf.current;
  if (!chosen || active) return;
  clearResult();
  const controller = new AbortController();
  active = controller;
  const kind = outputKind();
  const total = chosen.found.pages;
  let downloaded = 0;
  go.disabled = true;
  stop.hidden = false;
  progress.hidden = false;
  progress.value = 0;
  status.textContent = `Getting ready to read ${chosen.file.name}…`;
  try {
    const reply = await call<OcrReply>("ocr", {
      file: chosen.file, password: password || undefined, language: language(), output: kind, skipText: skip.checked,
    } satisfies OcrRequest, {
      signal: controller.signal,
      onProgress: (value) => { progress.value = value; },
      onEvent: (value) => {
        const event = value as OcrEvent;
        if (event.kind === "download") {
          downloaded += event.bytes;
          status.textContent = `Getting the language files… ${formatBytes(downloaded)}`;
        } else {
          status.textContent = event.page < total
            ? `Read page ${event.page} of ${total}. Reading page ${event.page + 1}…`
            : `Read page ${event.page} of ${total}.`;
        }
      },
    });
    const parts = [`Read ${pagesLabel(reply.read)} in ${seconds(reply.milliseconds)} s. ${reply.words.toLocaleString("en-IN")} words found.`];
    if (reply.skipped.length) {
      parts.push(`${pagesLabel(reply.skipped.length)} already had text and ${reply.skipped.length === 1 ? "was" : "were"} left as ${reply.skipped.length === 1 ? "it was" : "they were"}.`);
    }
    if (!reply.words && !reply.skipped.length) parts.push("No text was found. Check the language, or try a clearer scan.");
    summary.textContent = parts.join(" ");
    status.textContent = "";
    const blob = kind === "pdf" && reply.pdf ? reply.pdf : new Blob([reply.text], { type: "text/plain;charset=utf-8" });
    const name = ocrFileName(chosen.file.name, kind === "pdf" && reply.pdf ? "pdf" : "txt");
    link = URL.createObjectURL(blob);
    download.href = link;
    download.download = name;
    outputFiles.set(download, blob);
    download.textContent = `Download ${name} (${formatBytes(blob.size)})`;
    output.value = reply.text;
    result.hidden = false;
    void showNotice();
  } catch (error) {
    if (controller.signal.aborted) {
      status.textContent = "Stopped.";
      return;
    }
    if (error instanceof PdfRenderError && (error.code === "wrong-password" || error.code === "password-needed")) {
      password = "";
      fail("That password is not right. Capital and small letters must match.");
      passwordForm.hidden = false;
      passwordInput.select();
    } else fail(messageOf(error, "The text could not be read from this PDF."));
  } finally {
    progress.hidden = true;
    stop.hidden = true;
    if (active === controller) active = undefined;
    ready();
  }
}

const pdf = onePdf<Checked>("/ocr-pdf", info, {
  reading: "checking…",
  check,
  show: (file, found) => nameAndSize(file, found.locked ? "locked with a password" : pagesLabel(found.pages)),
  onChange: (picked) => {
    active?.abort();
    clearResult();
    status.textContent = "";
    password = "";
    passwordInput.value = "";
    passwordForm.hidden = !picked?.found.locked;
    if (picked?.found.locked) {
      status.textContent = "This PDF has a password. Type it to read the pages. It is used only for this and never saved.";
      passwordInput.focus();
    }
    ready();
  },
});

passwordShow.addEventListener("change", () => { passwordInput.type = passwordShow.checked ? "text" : "password"; });
passwordForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const chosen = pdf.current;
  if (!chosen || !passwordInput.value) return;
  try {
    const { pages } = await call<CountReply>("count", { file: chosen.file, password: passwordInput.value } satisfies CountRequest);
    password = passwordInput.value;
    passwordInput.value = "";
    passwordForm.hidden = true;
    chosen.found.pages = pages;
    info.replaceChildren(...nameAndSize(chosen.file, "locked with a password", pagesLabel(pages)));
    status.textContent = "";
  } catch (error) {
    if (error instanceof PdfRenderError && error.code === "wrong-password") {
      fail("That password is not right. Capital and small letters must match.");
      passwordInput.select();
    } else fail(messageOf(error, "This PDF could not be opened."));
  }
  ready();
});
go.addEventListener("click", () => void start());
stop.addEventListener("click", () => {
  // A page being read cannot be interrupted: start a fresh worker instead.
  stopWorker();
  status.textContent = "Stopped.";
});
languageSelect.addEventListener("change", () => void showNotice());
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
    clearResult();
    password = "";
    passwordInput.value = "";
    stopWorker();
  }
});
