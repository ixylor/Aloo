import { outputFiles } from "./output-file";
/** PDF to Word, Excel and PowerPoint: the page side. The work happens in workers/pdf-office.ts. */
import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { PdfRenderError } from "../../../../../engines/pdfrender/js/errors";
import { asRenderError } from "../../lib/pdf-render-client";
import { pageCount as pagesLabel } from "../../lib/pdf-pages";
import { formatBytes } from "../../lib/format";
import { isOcrLanguage, type OcrLanguage } from "../../lib/ocr";
import { downloadNotice, languageFilesReady } from "../../lib/ocr-download";
import { maxOfficeBytes, maxOfficePages, officeFileName, type OfficeKind } from "../../lib/pdf-office";
import { messageOf, seconds } from "./pdf-client";
import { nameAndSize, onePdf } from "./single-pdf";
import type { CheckReply, CheckRequest, ConvertEvent, ConvertReply, ConvertRequest } from "../../workers/pdf-office";

const $ = <T extends Element>(selector: string) => document.querySelector<T>(selector)!;
const root = $<HTMLElement>("#office");
const kind = (root.dataset.kind ?? "word") as OfficeKind;
const route = { word: "/pdf-to-word", excel: "/pdf-to-excel", powerpoint: "/pdf-to-powerpoint" }[kind];
const info = $<HTMLElement>("#pdf-file");
const passwordForm = $<HTMLFormElement>("#office-password");
const passwordInput = $<HTMLInputElement>("#office-password-input");
const passwordShow = $<HTMLInputElement>("#office-password-show");
const options = $<HTMLFieldSetElement>("#office-options");
const ocr = $<HTMLInputElement>("#office-ocr");
const languageRow = $<HTMLElement>("#office-language-row");
const languageSelect = $<HTMLSelectElement>("#office-language");
const notice = $<HTMLElement>("#office-notice");
const go = $<HTMLButtonElement>("#office-go");
const stop = $<HTMLButtonElement>("#office-stop");
const status = $<HTMLElement>("#office-status");
const progress = $<HTMLProgressElement>("#office-progress");
const result = $<HTMLElement>("#office-result");
const summary = $<HTMLElement>("#office-summary");
const download = $<HTMLAnchorElement>("#office-download");

interface Checked { pages: number; withoutText: number; locked: boolean }

let worker: Worker | undefined;
let active: AbortController | undefined;
let link = "";
/** The password typed for the chosen PDF; used for its jobs only and dropped with the file. */
let password = "";

function officeWorker() {
  if (!worker) {
    worker = new Worker(new URL("../../workers/pdf-office.ts", import.meta.url), { type: "module" });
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
    return await runTask<T>(officeWorker(), type, payload, more);
  } catch (error) {
    throw asRenderError(error);
  }
}

const language = (): OcrLanguage => isOcrLanguage(languageSelect.value) ? languageSelect.value : "eng";
const chosenValue = (name: string) => options.querySelector<HTMLInputElement>(`input[name=${name}]:checked`)?.value;

async function showNotice() {
  languageRow.hidden = !ocr.checked;
  const chosen = language();
  const text = ocr.checked && !(await languageFilesReady(chosen)) ? downloadNotice(chosen) : "";
  notice.textContent = text;
  notice.hidden = !text;
}

async function check(file: File): Promise<Checked> {
  if (file.size > maxOfficeBytes) throw new Error("This PDF is larger than 200 MB. Split it into smaller PDFs first.");
  try {
    return { ...(await call<CheckReply>("check", { file } satisfies CheckRequest)), locked: false };
  } catch (error) {
    if (error instanceof PdfRenderError && error.code === "password-needed") return { pages: 0, withoutText: 0, locked: true };
    throw error;
  }
}

function clearResult() {
  if (link) URL.revokeObjectURL(link);
  link = "";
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

/** Says which pages look scanned and whether they will be read. */
function scanNote(found: Checked) {
  if (!found.withoutText) return "";
  const which = found.withoutText === Math.min(found.pages, maxOfficePages)
    ? "This PDF looks scanned: its pages are pictures."
    : `${pagesLabel(found.withoutText)} ${found.withoutText === 1 ? "looks" : "look"} scanned.`;
  return ocr.checked ? `${which} They will be read to find the words.` : `${which} Turn on “Read scanned pages too” to read the words in them.`;
}

/** Pages without text: reading them is on by default only when there are some. */
function describe(found: Checked) {
  ocr.checked = found.withoutText > 0;
  void showNotice();
  status.textContent = scanNote(found);
}

function finished(reply: ConvertReply) {
  const parts = [`Made from ${pagesLabel(reply.converted)} in ${seconds(reply.milliseconds)} s.`];
  if (kind === "word" || kind === "excel") {
    if (reply.tables) parts.push(`${reply.tables} ${reply.tables === 1 ? "table" : "tables"} found.`);
  }
  if (kind === "word" && reply.pictures && chosenValue("office-look") !== "look") {
    parts.push(`${reply.pictures} ${reply.pictures === 1 ? "picture" : "pictures"}.`);
  }
  if (reply.readPages.length) parts.push(`${pagesLabel(reply.readPages.length)} read from scans.`);
  if (reply.emptyPages.length) {
    const list = reply.emptyPages.length > 8 ? `${reply.emptyPages.length} pages` : `Page${reply.emptyPages.length === 1 ? "" : "s"} ${reply.emptyPages.join(", ")}`;
    parts.push(`${list} had no text${ocr.checked ? " that could be read" : " (scans): turn on “Read scanned pages too” to read them"}.`);
  }
  if (reply.converted < reply.pages) {
    parts.push(`Only the first ${maxOfficePages} of ${reply.pages} pages were done. Split the PDF and convert the rest separately.`);
  }
  summary.textContent = parts.join(" ");
}

async function start() {
  const chosen = pdf.current;
  if (!chosen || active) return;
  clearResult();
  const controller = new AbortController();
  active = controller;
  let downloaded = 0;
  go.disabled = true;
  stop.hidden = false;
  progress.hidden = false;
  progress.value = 0;
  status.textContent = `Reading ${chosen.file.name}…`;
  try {
    const request: ConvertRequest = {
      file: chosen.file, password: password || undefined, kind, title: chosen.file.name.replace(/\.pdf$/i, ""),
      keepLook: chosenValue("office-look") === "look",
      slides: chosenValue("office-slides") === "page" ? "page" : "wide",
      ocr: ocr.checked, language: language(),
    };
    const reply = await call<ConvertReply>("convert", request, {
      signal: controller.signal,
      onProgress: (value) => { progress.value = value; },
      onEvent: (value) => {
        const event = value as ConvertEvent;
        if (event.kind === "download") {
          downloaded += event.bytes;
          status.textContent = `Getting the language files… ${formatBytes(downloaded)}`;
        } else {
          status.textContent = event.page < event.pages ? `Done page ${event.page} of ${event.pages}…` : "Putting the file together…";
        }
      },
    });
    finished(reply);
    status.textContent = "";
    const name = officeFileName(chosen.file.name, kind);
    link = URL.createObjectURL(reply.blob);
    download.href = link;
    download.download = name;
    outputFiles.set(download, reply.blob);
    download.textContent = `Download ${name} (${formatBytes(reply.blob.size)})`;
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
    } else fail(messageOf(error, "This PDF could not be converted."));
  } finally {
    progress.hidden = true;
    stop.hidden = true;
    if (active === controller) active = undefined;
    ready();
  }
}

const pdf = onePdf<Checked>(route, info, {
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
      status.textContent = "This PDF has a password. Type it to open it. It is used only for this and never saved.";
      passwordInput.focus();
    } else if (picked) describe(picked.found);
    ready();
  },
});

passwordShow.addEventListener("change", () => { passwordInput.type = passwordShow.checked ? "text" : "password"; });
passwordForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const chosen = pdf.current;
  if (!chosen || !passwordInput.value) return;
  try {
    const found = await call<CheckReply>("check", { file: chosen.file, password: passwordInput.value } satisfies CheckRequest);
    password = passwordInput.value;
    passwordInput.value = "";
    passwordForm.hidden = true;
    Object.assign(chosen.found, found);
    info.replaceChildren(...nameAndSize(chosen.file, "locked with a password", pagesLabel(found.pages)));
    status.textContent = "";
    describe(chosen.found);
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
ocr.addEventListener("change", () => {
  void showNotice();
  const picked = pdf.current;
  if (picked && !active && !picked.found.locked && result.hidden) status.textContent = scanNote(picked.found);
});
languageSelect.addEventListener("change", () => void showNotice());

window.addEventListener("pagehide", (event) => {
  if (!event.persisted) {
    clearResult();
    password = "";
    passwordInput.value = "";
    stopWorker();
  }
});
