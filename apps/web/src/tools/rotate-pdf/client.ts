import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { editedName, parseRanges, turns, type TurnChoice } from "../../lib/pdf-pages";
import { pdfWorker, resultRow, stopPdfWorker } from "../shared/pdf-client";
import { singlePdf } from "../shared/single-pdf";
import type { PdfReply, RotateRequest } from "../../workers/pdfedit";

const info = document.querySelector<HTMLElement>("#pdf-file")!;
const options = document.querySelector<HTMLFieldSetElement>("#rotate-options")!;
const turn = document.querySelector<HTMLSelectElement>("#rotate-turn")!;
const pagesInput = document.querySelector<HTMLInputElement>("#rotate-pages")!;
const go = document.querySelector<HTMLButtonElement>("#rotate-go")!;
const status = document.querySelector<HTMLElement>("#rotate-status")!;
const results = document.querySelector<HTMLElement>("#rotate-results")!;

let links: string[] = [];
let active: AbortController | undefined;

const which = () => document.querySelector<HTMLInputElement>("input[name=rotate-which]:checked")!.value;

function reset() {
  active?.abort();
  active = undefined;
  for (const url of links) URL.revokeObjectURL(url);
  links = [];
  results.hidden = true;
  results.replaceChildren();
}

/** The turn for each page, or a problem to show. */
function plan() {
  const chosen = pdf.current;
  if (!chosen) return undefined;
  const amount = Number(turn.value) as TurnChoice;
  if (which() === "all") return turns(chosen.pages, amount, "all");
  const ranges = parseRanges(pagesInput.value, chosen.pages);
  if ("problem" in ranges) return ranges.problem;
  return turns(chosen.pages, amount, ranges.groups.flat());
}

function update() {
  reset();
  pagesInput.disabled = which() !== "some";
  const planned = plan();
  status.textContent = typeof planned !== "string" ? "" : pagesInput.value.trim() ? planned : "Type the pages to turn, like 1-3, 5.";
  go.disabled = !Array.isArray(planned);
}

async function rotate() {
  const chosen = pdf.current;
  const planned = plan();
  if (!chosen || !Array.isArray(planned)) return;
  reset();
  const controller = new AbortController();
  active = controller;
  const name = editedName(chosen.file.name, "rotated");
  const row = resultRow(results, `Turning pages of ${chosen.file.name}…`, links, controller);
  go.disabled = true;
  try {
    const reply = await runTask<PdfReply>(pdfWorker(), "rotate",
      { file: chosen.file, turns: planned } satisfies RotateRequest, { signal: controller.signal });
    row.done(name, reply.blob, reply.pages, reply.milliseconds);
  } catch (error) {
    if (!controller.signal.aborted) row.fail(error);
  } finally {
    if (active === controller) active = undefined;
    go.disabled = !Array.isArray(plan());
  }
}

const pdf = singlePdf("/rotate-pdf", info, update);
options.addEventListener("input", update);
go.addEventListener("click", () => void rotate());
window.addEventListener("pagehide", (event) => {
  if (!event.persisted) {
    reset();
    stopPdfWorker();
  }
});
