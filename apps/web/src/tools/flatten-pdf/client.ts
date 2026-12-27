import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { editedName } from "../../lib/pdf-pages";
import { element, pdfWorker, resultRow, stopPdfWorker } from "../shared/pdf-client";
import { singlePdf } from "../shared/single-pdf";
import type { FileRequest, FlattenReply } from "../../workers/pdfedit";

const info = document.querySelector<HTMLElement>("#pdf-file")!;
const go = document.querySelector<HTMLButtonElement>("#flatten-go")!;
const status = document.querySelector<HTMLElement>("#flatten-status")!;
const results = document.querySelector<HTMLElement>("#flatten-results")!;

let links: string[] = [];
let active: AbortController | undefined;

function reset() {
  active?.abort();
  active = undefined;
  for (const url of links) URL.revokeObjectURL(url);
  links = [];
  results.hidden = true;
  results.replaceChildren();
  status.textContent = "";
}

async function flatten() {
  const chosen = pdf.current;
  if (!chosen) return;
  reset();
  const controller = new AbortController();
  active = controller;
  const name = editedName(chosen.file.name, "flattened");
  const row = resultRow(results, `Flattening ${chosen.file.name}…`, links, controller);
  go.disabled = true;
  try {
    const reply = await runTask<FlattenReply>(pdfWorker(), "flatten", { file: chosen.file } satisfies FileRequest,
      { signal: controller.signal });
    row.done(name, reply.blob, reply.pages, reply.milliseconds);
    row.row.append(element("p", reply.flattened
      ? `${reply.flattened} form ${reply.flattened === 1 ? "field or comment is" : "fields and comments are"} now part of the pages.`
      : "This PDF had no form fields or comments to flatten. The copy looks the same as the original."));
  } catch (error) {
    if (!controller.signal.aborted) row.fail(error);
  } finally {
    if (active === controller) active = undefined;
    go.disabled = !pdf.current;
  }
}

const pdf = singlePdf("/flatten-pdf", info, (chosen) => {
  reset();
  go.disabled = !chosen;
});
go.addEventListener("click", () => void flatten());
window.addEventListener("pagehide", (event) => {
  if (!event.persisted) {
    reset();
    stopPdfWorker();
  }
});
