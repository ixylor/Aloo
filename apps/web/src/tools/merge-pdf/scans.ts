/** Merge PDFs, "Front and back scans": interleaves a fronts PDF and a backs PDF. */
import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { formatBytes } from "../../lib/format";
import { pageCount } from "../../lib/pdf-pages";
import { interleave, scansName } from "../../lib/pdf-scans";
import { countPages, isPdf, messageOf, pdfWorker, resultRow } from "../shared/pdf-client";
import type { PdfReply, ScansRequest } from "../../workers/pdfedit";

const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const scans = $<HTMLElement>("#merge-scans");
const reversed = $<HTMLInputElement>("#merge-reversed");
const go = $<HTMLButtonElement>("#merge-scans-go");
const status = $<HTMLElement>("#merge-status");
const results = $<HTMLElement>("#merge-results");
/** The usual merge: shown when "PDFs one after another" is chosen. */
const joinParts = [$("#drop-image"), $(".merge-go")];

interface Side { file: File; pages?: number; problem?: string }
const sides: [Side | undefined, Side | undefined] = [undefined, undefined];
const inputs = [$<HTMLInputElement>("#merge-fronts"), $<HTMLInputElement>("#merge-backs")];
const infos = [$<HTMLElement>("#merge-fronts-info"), $<HTMLElement>("#merge-backs-info")];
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

function plan() {
  const [fronts, backs] = sides;
  if (fronts?.pages === undefined || backs?.pages === undefined) return undefined;
  return interleave(fronts.pages, backs.pages, reversed.checked);
}

function show() {
  sides.forEach((side, index) => {
    infos[index].textContent = !side ? "" : side.problem ?? (side.pages === undefined ? "counting pages…"
      : `${pageCount(side.pages)} · ${formatBytes(side.file.size)}`);
  });
  const planned = plan();
  status.textContent = planned && !Array.isArray(planned) ? planned.problem : sides.find((side) => side?.problem)?.problem ?? "";
  go.disabled = !Array.isArray(planned) || !!active;
}

async function choose(index: 0 | 1, file: File | undefined) {
  reset();
  if (!file) return;
  if (!isPdf(file)) {
    sides[index] = { file, problem: "Choose a PDF file." };
    show();
    return;
  }
  const side: Side = { file };
  sides[index] = side;
  show();
  try {
    side.pages = await countPages(file);
  } catch (error) {
    side.problem = `${file.name}: ${messageOf(error, "This PDF could not be read.")}`;
  }
  if (sides[index] === side) show();
}

async function merge() {
  const planned = plan();
  const [fronts, backs] = sides;
  if (!fronts || !backs || !Array.isArray(planned)) return;
  reset();
  const controller = new AbortController();
  active = controller;
  const name = scansName(fronts.file.name);
  const row = resultRow(results, `Making ${name}…`, links, controller);
  go.disabled = true;
  try {
    const reply = await runTask<PdfReply>(pdfWorker(), "scans",
      { fronts: fronts.file, backs: backs.file, reversed: reversed.checked } satisfies ScansRequest,
      { signal: controller.signal, onProgress(value) { row.progress.value = value; } });
    row.done(name, reply.blob, reply.pages, reply.milliseconds);
  } catch (error) {
    if (!controller.signal.aborted) row.fail(error);
  } finally {
    if (active === controller) active = undefined;
    show();
  }
}

inputs.forEach((input, index) => input.addEventListener("change", () => void choose(index as 0 | 1, input.files?.[0])));
reversed.addEventListener("change", () => {
  reset();
  show();
});
go.addEventListener("click", () => void merge());
$("#merge-mode").addEventListener("change", () => {
  const scanning = document.querySelector<HTMLInputElement>("input[name=merge-mode]:checked")?.value === "scans";
  reset();
  scans.hidden = !scanning;
  for (const part of joinParts) part.hidden = scanning;
  $("#merge-list").hidden = scanning || !document.querySelector("#merge-files > li");
  status.textContent = "";
  if (scanning) show();
});
