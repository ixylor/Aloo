import { outputFiles } from "../shared/output-file";
import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { PdfRenderError } from "../../../../../engines/pdfrender/js/errors";
import { asRenderError } from "../../lib/pdf-render-client";
import { pageCount as pagesLabel } from "../../lib/pdf-pages";
import {
  formatPage, maxCharacters, noTextMessage, textFileName, textFormats, type PageText, type TextFormat,
} from "../../lib/pdf-text";
import { element, messageOf, seconds } from "../shared/pdf-client";
import { nameAndSize, onePdf } from "../shared/single-pdf";
import type { CountReply, CountRequest, ExtractReply, ExtractRequest } from "./worker";

/** Most bytes this page opens: the whole PDF is held in the engine's memory. */
const maxBytes = 500 * 1024 ** 2;

const info = document.querySelector<HTMLElement>("#pdf-file")!;
const passwordForm = document.querySelector<HTMLFormElement>("#text-password")!;
const passwordInput = document.querySelector<HTMLInputElement>("#text-password-input")!;
const passwordShow = document.querySelector<HTMLInputElement>("#text-password-show")!;
const options = document.querySelector<HTMLFieldSetElement>("#text-options")!;
const go = document.querySelector<HTMLButtonElement>("#text-go")!;
const status = document.querySelector<HTMLElement>("#text-status")!;
const progress = document.querySelector<HTMLProgressElement>("#text-progress")!;
const notes = document.querySelector<HTMLUListElement>("#text-notes")!;
const result = document.querySelector<HTMLElement>("#text-result")!;
const output = document.querySelector<HTMLTextAreaElement>("#text-output")!;
const copy = document.querySelector<HTMLButtonElement>("#text-copy")!;
const download = document.querySelector<HTMLAnchorElement>("#text-download")!;

interface Checked { pages: number; locked: boolean }

let worker: Worker | undefined;
let active: AbortController | undefined;
/** Pages read so far, and the file they came from. */
let pages: PageText[] = [];
let readFrom: File | undefined;
let link = "";
let timer: ReturnType<typeof setTimeout> | undefined;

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

async function call<T>(type: string, payload: unknown, more: Parameters<typeof runTask>[3] = {}) {
  try {
    return await runTask<T>(textWorker(), type, payload, more);
  } catch (error) {
    throw asRenderError(error);
  }
}

const format = () => (options.querySelector<HTMLInputElement>("input[name=text-format]:checked")?.value ?? "plain") as TextFormat;

async function check(file: File): Promise<Checked> {
  if (file.size > maxBytes) throw new Error("This PDF is larger than 500 MB. Split it into smaller PDFs first.");
  try {
    return { pages: (await call<CountReply>("count", { file } satisfies CountRequest)).pages, locked: false };
  } catch (error) {
    if (error instanceof PdfRenderError && error.code === "password-needed") return { pages: 0, locked: true };
    throw error;
  }
}

/** The text of every page read so far, in the chosen format. */
function fullText() {
  const parts = pages.map((page) => formatPage(page, format())).filter((part) => part);
  return parts.length ? parts.join("\n\n") + "\n" : "";
}

function showText() {
  clearTimeout(timer);
  timer = undefined;
  const text = fullText();
  output.value = text;
  if (link) URL.revokeObjectURL(link);
  link = "";
  const chosen = format();
  if (text && readFrom) {
    const blob = new Blob([text], { type: `${textFormats[chosen].type};charset=utf-8` });
    link = URL.createObjectURL(blob);
    download.href = link;
    download.download = textFileName(readFrom.name, chosen);
    outputFiles.set(download, blob);
    download.textContent = `Download ${download.download}`;
    download.hidden = false;
  } else download.hidden = true;
  result.hidden = !pages.length;
}

/** Shows new pages at most a few times a second, so long PDFs don't redraw the box for every page. */
function showSoon() {
  timer ??= setTimeout(showText, 250);
}

function reset() {
  active?.abort();
  active = undefined;
  clearTimeout(timer);
  timer = undefined;
  pages = [];
  readFrom = undefined;
  if (link) URL.revokeObjectURL(link);
  link = "";
  output.value = "";
  result.hidden = true;
  notes.replaceChildren();
  notes.hidden = true;
  progress.hidden = true;
  status.removeAttribute("data-state");
  status.classList.remove("result");
}

function fail(message: string) {
  status.classList.add("result");
  status.dataset.state = "error";
  status.textContent = message;
}

async function extract(password?: string) {
  const chosen = pdf.current;
  if (!chosen) return;
  reset();
  const controller = new AbortController();
  active = controller;
  readFrom = chosen.file;
  go.disabled = true;
  progress.hidden = false;
  progress.value = 0;
  status.textContent = `Reading ${chosen.file.name}…`;
  try {
    const reply = await call<ExtractReply>("extract", { file: chosen.file, password } satisfies ExtractRequest, {
      signal: controller.signal,
      onProgress: (value) => { progress.value = value; },
      onEvent: (value) => {
        const page = value as PageText;
        pages.push(page);
        if (!page.lines.length) {
          notes.append(element("li", noTextMessage(page.page)));
          notes.hidden = false;
        }
        showSoon();
      },
    });
    if (password) {
      passwordInput.value = "";
      passwordForm.hidden = true;
    }
    showText();
    const found = reply.read - reply.empty.length;
    const parts = [`Read ${pagesLabel(reply.read)} in ${seconds(reply.milliseconds)} s.`];
    if (!found) parts.push("No page has text to copy. It may be a scanned PDF. Use OCR PDF to read it.");
    else parts.push(`${reply.characters.toLocaleString("en-IN")} characters.`);
    if (reply.read < reply.pages) {
      parts.push(`Stopped after page ${reply.read}: the text is over ${maxCharacters.toLocaleString("en-IN")} characters. Split the PDF and read the rest separately.`);
    }
    status.textContent = parts.join(" ");
    if (reply.empty.length) {
      const link = element("a", "Open OCR PDF");
      link.href = "/ocr-pdf";
      status.append(" ", link);
    }
  } catch (error) {
    if (controller.signal.aborted) return;
    showText();
    if (error instanceof PdfRenderError && (error.code === "wrong-password" || error.code === "password-needed")) {
      fail("That password is not right. Capital and small letters must match.");
      passwordForm.hidden = false;
      passwordInput.select();
    } else fail(messageOf(error, "The text could not be read from this PDF."));
  } finally {
    progress.hidden = true;
    if (active === controller) active = undefined;
    go.disabled = !pdf.current || pdf.current.found.locked;
  }
}

const pdf = onePdf<Checked>("/pdf-to-text", info, {
  reading: "checking…",
  check,
  show: (file, found) => nameAndSize(file, found.locked ? "locked with a password" : pagesLabel(found.pages)),
  onChange: (picked) => {
    reset();
    status.textContent = "";
    passwordInput.value = "";
    passwordForm.hidden = !picked?.found.locked;
    go.disabled = !picked || picked.found.locked;
    if (picked?.found.locked) {
      status.textContent = "This PDF has a password. Type it to read the text. It is used only for this and never saved.";
      passwordInput.focus();
    }
  },
});

passwordShow.addEventListener("change", () => { passwordInput.type = passwordShow.checked ? "text" : "password"; });
passwordForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const password = passwordInput.value;
  if (password) void extract(password);
});
go.addEventListener("click", () => void extract());
options.addEventListener("change", () => { if (pages.length && !active) showText(); });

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
    reset();
    passwordInput.value = "";
    stopWorker();
  }
});
