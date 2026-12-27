import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { formatBytes, parseSize } from "../../lib/format";
import { editedName, pageCount } from "../../lib/pdf-pages";
import type { PdfPreset } from "../../lib/pdf-compress";
import { countPages, element, pdfWorker, resultRow, stopPdfWorker } from "../shared/pdf-client";
import { nameAndSize, onePdf } from "../shared/single-pdf";
import type { CompressPdfReply, CompressPdfRequest } from "../../workers/pdfedit";

const info = document.querySelector<HTMLElement>("#pdf-file")!;
const target = document.querySelector<HTMLInputElement>("#pdf-target")!;
const sizes = document.querySelectorAll<HTMLButtonElement>("[data-size]");
const presetButtons = document.querySelectorAll<HTMLButtonElement>("[data-preset]");
const go = document.querySelector<HTMLButtonElement>("#compress-go")!;
const status = document.querySelector<HTMLElement>("#compress-status")!;
const results = document.querySelector<HTMLElement>("#compress-results")!;

let preset: PdfPreset | null = null;
let links: string[] = [];
let active: AbortController | undefined;

function reset() {
  active?.abort();
  active = undefined;
  for (const url of links) URL.revokeObjectURL(url);
  links = [];
  results.hidden = true;
  results.replaceChildren();
}

/** Marks the quick size or preset in use; a typed size turns presets off. */
function showChoice() {
  const bytes = preset ? null : parseSize(target.value);
  for (const button of sizes) button.setAttribute("aria-pressed", String(bytes !== null && bytes === parseSize(button.dataset.size!)));
  for (const button of presetButtons) button.setAttribute("aria-pressed", String(button.dataset.preset === preset));
  const invalid = !preset && !(bytes && bytes > 0);
  target.setAttribute("aria-invalid", String(invalid && target.value.trim() !== ""));
  status.textContent = invalid ? "Enter a target size, such as 200 KB, or choose Smallest, Balanced or Best quality." : "";
  go.disabled = invalid || !pdf.current;
}

const pdf = onePdf("/compress-pdf", info, {
  reading: "counting pages…",
  check: (file) => countPages(file),
  show: (file, pages) => nameAndSize(file, pageCount(pages)),
  onChange() {
    reset();
    showChoice();
  },
});

function summary(file: File, reply: CompressPdfReply, bytes: number | null) {
  const before = `Before ${formatBytes(file.size)} → ${formatBytes(reply.blob.size)}`;
  if (reply.alreadyUnder) return `${formatBytes(file.size)} is already under ${formatBytes(bytes!)}, so the PDF is kept as it is.`;
  if (reply.keptOriginal) return `${before}. This PDF is already as small as Alloo can make it, so it is kept as it is.`;
  if (bytes !== null && reply.hitTarget) return `${before} (under ${formatBytes(bytes)}).`;
  return `${before}.`;
}

async function compress() {
  const chosen = pdf.current;
  if (!chosen) return;
  const bytes = preset ? null : parseSize(target.value);
  if (!preset && !(bytes && bytes > 0)) return;
  reset();
  const controller = new AbortController();
  active = controller;
  const name = editedName(chosen.file.name, "compressed");
  const row = resultRow(results, `Compressing ${chosen.file.name}…`, links, controller);
  go.disabled = true;
  try {
    const request: CompressPdfRequest = { file: chosen.file, preset: preset ?? "balanced", ...(bytes ? { targetBytes: bytes } : {}) };
    const reply = await runTask<CompressPdfReply>(pdfWorker(), "compress", request, {
      signal: controller.signal,
      onProgress: (value) => { row.progress.value = value; },
    });
    const file = reply.keptOriginal ? chosen.file.name : name;
    row.done(file, reply.blob, reply.pages, reply.milliseconds);
    const notes = [element("p", summary(chosen.file, reply, bytes))];
    if (!reply.hitTarget && bytes !== null) {
      row.row.dataset.state = "error";
      notes.push(element("p", `Could not get under ${formatBytes(bytes)} without making the pages hard to read. The smallest Alloo could make is ${formatBytes(reply.blob.size)}.`));
    }
    if (reply.pictures === 0 && !reply.alreadyUnder) notes.push(element("p", "This PDF has no photos or scans to make smaller; only its structure was packed tighter."));
    for (const note of notes) row.row.insertBefore(note, row.row.lastElementChild);
  } catch (error) {
    if (!controller.signal.aborted) row.fail(error);
  } finally {
    if (active === controller) active = undefined;
    showChoice();
  }
}

target.addEventListener("input", () => {
  preset = null;
  reset();
  showChoice();
});
for (const button of sizes) button.addEventListener("click", () => {
  preset = null;
  target.value = button.dataset.size!;
  reset();
  showChoice();
  void compress();
});
for (const button of presetButtons) button.addEventListener("click", () => {
  preset = button.dataset.preset as PdfPreset;
  target.value = "";
  reset();
  showChoice();
  void compress();
});
go.addEventListener("click", () => void compress());
showChoice();
window.addEventListener("pagehide", (event) => {
  if (!event.persisted) {
    reset();
    stopPdfWorker();
  }
});
