import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { editedName } from "../../lib/pdf-pages";
import { checkNumberOptions, numberLabels, type NumberFormat, type NumberSpot, type PageNumberOptions } from "../../lib/pdf-page-numbers";
import { choosePages, pointsPerMm } from "../../lib/pdf-stamp";
import { element, pdfWorker, resultRow, stopPdfWorker } from "../shared/pdf-client";
import { showResultPage, stopPdfRenderWorker } from "../shared/pdf-preview";
import { singlePdf } from "../shared/single-pdf";
import type { MarkedReply, PageNumbersRequest } from "../../workers/pdfedit";

const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const info = $("#pdf-file");
const mode = $<HTMLSelectElement>("#number-mode");
const format = $<HTMLSelectElement>("#number-format");
const prefix = $<HTMLInputElement>("#number-prefix");
const digits = $<HTMLInputElement>("#number-digits");
const start = $<HTMLInputElement>("#number-start");
const spot = $<HTMLSelectElement>("#number-spot");
const size = $<HTMLInputElement>("#number-size");
const margin = $<HTMLInputElement>("#number-margin");
const skip = $<HTMLInputElement>("#number-skip");
const pages = $<HTMLInputElement>("#number-pages");
const example = $("#number-example");
const go = $<HTMLButtonElement>("#number-go");
const status = $("#number-status");
const results = $("#number-results");
const preview = $("#number-preview");

let links: string[] = [];
let active: AbortController | undefined;

function reset() {
  active?.abort();
  active = undefined;
  for (const url of links) URL.revokeObjectURL(url);
  links = [];
  results.hidden = true;
  results.replaceChildren();
  preview.hidden = true;
}

function options(): PageNumberOptions {
  const bates = mode.value === "bates";
  return {
    spot: spot.value as NumberSpot, format: format.value as NumberFormat, start: start.valueAsNumber,
    size: size.valueAsNumber, margin: margin.valueAsNumber * pointsPerMm, skipFirst: skip.checked,
    bates: bates ? { prefix: prefix.value, digits: digits.valueAsNumber } : undefined,
  };
}

function refresh() {
  const bates = mode.value === "bates";
  $("#number-format-field").hidden = bates;
  $("#number-prefix-field").hidden = !bates;
  $("#number-digits-field").hidden = !bates;
  const chosen = options();
  const problem = checkNumberOptions(chosen);
  if (!problem) {
    const total = pdf.current?.pages ?? 9;
    const picked = choosePages(pages.value, total);
    const labels = numberLabels("pages" in picked ? picked.pages : [], chosen);
    const shown = labels.slice(0, 3).map(({ label }) => label);
    if (labels.length > 3) shown.push(`… ${labels.at(-1)!.label}`);
    example.textContent = shown.length ? `For example: ${shown.join(", ")}` : "";
  } else {
    example.textContent = "";
  }
  status.textContent = pdf.current ? problem : "";
  go.disabled = !pdf.current || Boolean(problem) || Boolean(active);
}

async function addNumbers() {
  const chosen = pdf.current;
  if (!chosen || checkNumberOptions(options())) return;
  reset();
  const controller = new AbortController();
  active = controller;
  refresh();
  const name = editedName(chosen.file.name, "numbered");
  const row = resultRow(results, `Adding page numbers to ${chosen.file.name}…`, links, controller);
  try {
    const reply = await runTask<MarkedReply>(pdfWorker(), "pageNumbers",
      { file: chosen.file, pages: pages.value, options: options() } satisfies PageNumbersRequest,
      { signal: controller.signal, onProgress: (value) => { row.progress.value = value; } });
    row.done(name, reply.blob, reply.pages, reply.milliseconds);
    row.row.append(element("p", reply.marked === reply.pages
      ? "Every page has a number."
      : `${reply.marked} of ${reply.pages} pages have a number.`));
    await showResultPage(preview, reply.blob, controller.signal);
  } catch (error) {
    if (!controller.signal.aborted) row.fail(error);
  } finally {
    if (active === controller) active = undefined;
    refresh();
  }
}

const pdf = singlePdf("/page-numbers-pdf", info, () => {
  reset();
  refresh();
});
for (const control of [mode, format, prefix, digits, start, spot, size, margin, skip, pages]) {
  control.addEventListener("input", refresh);
  control.addEventListener("change", refresh);
}
go.addEventListener("click", () => void addNumbers());
refresh();
window.addEventListener("pagehide", (event) => {
  if (!event.persisted) {
    reset();
    stopPdfWorker();
    stopPdfRenderWorker();
  }
});
