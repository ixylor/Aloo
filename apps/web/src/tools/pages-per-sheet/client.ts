import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { editedName } from "../../lib/pdf-pages";
import { papers, type NUpOptions, type Order, type Paper, type PerSheet } from "../../lib/pdf-n-up";
import { pointsPerMm } from "../../lib/pdf-stamp";
import { element, pdfWorker, resultRow, stopPdfWorker } from "../shared/pdf-client";
import { showResultPage, stopPdfRenderWorker } from "../shared/pdf-preview";
import { singlePdf } from "../shared/single-pdf";
import type { NUpReply, NUpRequest } from "../../workers/pdfedit";

const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const info = $("#pdf-file");
const count = $<HTMLSelectElement>("#sheet-count");
const paper = $<HTMLSelectElement>("#sheet-paper");
const order = $<HTMLSelectElement>("#sheet-order");
const margin = $<HTMLSelectElement>("#sheet-margin");
const border = $<HTMLInputElement>("#sheet-border");
const go = $<HTMLButtonElement>("#sheet-go");
const results = $("#sheet-results");
const preview = $("#sheet-preview");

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

function refresh() {
  go.disabled = !pdf.current || Boolean(active);
}

async function makeSheets() {
  const chosen = pdf.current;
  if (!chosen) return;
  reset();
  const controller = new AbortController();
  active = controller;
  refresh();
  const options: NUpOptions = {
    perSheet: Number(count.value) as PerSheet, paper: paper.value as Paper, order: order.value as Order,
    margin: Number(margin.value) * pointsPerMm, border: border.checked,
  };
  const name = editedName(chosen.file.name, `${options.perSheet}-per-sheet`);
  const row = resultRow(results, `Putting ${options.perSheet} pages on each sheet…`, links, controller);
  try {
    const reply = await runTask<NUpReply>(pdfWorker(), "nUp", { file: chosen.file, options } satisfies NUpRequest,
      { signal: controller.signal, onProgress: (value) => { row.progress.value = value; } });
    row.done(name, reply.blob, reply.pages, reply.milliseconds);
    const sheets = reply.pages === 1 ? "1 sheet" : `${reply.pages} sheets`;
    const pages = reply.sourcePages === 1 ? "1 page" : `${reply.sourcePages} pages`;
    row.row.append(element("p", `${pages} on ${sheets} of ${papers[options.paper].name} paper, ${reply.landscape ? "sideways" : "upright"}.`));
    await showResultPage(preview, reply.blob, controller.signal);
  } catch (error) {
    if (!controller.signal.aborted) row.fail(error);
  } finally {
    if (active === controller) active = undefined;
    refresh();
  }
}

const pdf = singlePdf("/pages-per-sheet", info, () => {
  reset();
  refresh();
});
// Sheets made with other choices no longer match: clear them (but let a running job finish).
for (const control of [count, paper, order, margin, border]) control.addEventListener("change", () => { if (!active) reset(); });
go.addEventListener("click", () => void makeSheets());
refresh();
window.addEventListener("pagehide", (event) => {
  if (!event.persisted) {
    reset();
    stopPdfWorker();
    stopPdfRenderWorker();
  }
});
