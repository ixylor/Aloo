import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { editedName, pageCount } from "../../lib/pdf-pages";
import { detailLines } from "../../lib/pdf-details";
import { element, pdfWorker, resultRow, stopPdfWorker } from "../shared/pdf-client";
import { nameAndSize, onePdf } from "../shared/single-pdf";
import type { DetailsReply, FileRequest, PdfReply, RemoveDetailsRequest } from "../../workers/pdfedit";

const info = document.querySelector<HTMLElement>("#pdf-file")!;
const found = document.querySelector<HTMLElement>("#details-found")!;
const list = document.querySelector<HTMLElement>("#details-list")!;
const thumbs = document.querySelector<HTMLElement>("#details-thumbs")!;
const thumbsBox = document.querySelector<HTMLInputElement>("#details-thumbs-box")!;
const go = document.querySelector<HTMLButtonElement>("#details-go")!;
const results = document.querySelector<HTMLElement>("#details-results")!;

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

const pdf = onePdf("/pdf-remove-details", info, {
  reading: "reading details…",
  check: (file) => runTask<DetailsReply>(pdfWorker(), "details", { file } satisfies FileRequest),
  show: (file, details) => {
    const count = detailLines(details).length;
    return nameAndSize(file, count ? `${count} ${count === 1 ? "detail" : "details"} found` : "no document details found");
  },
  onChange(chosen) {
    reset();
    const lines = chosen ? detailLines(chosen.found) : [];
    list.replaceChildren(...lines.flatMap(({ label, value }) => [element("dt", label), element("dd", value)]));
    const pictures = chosen?.found.thumbnails ?? 0;
    thumbs.hidden = pictures === 0;
    thumbsBox.checked = lines.length === 0 && pictures > 0;
    thumbs.lastChild!.textContent = ` Also remove the small page previews (${pageCount(pictures)})`;
    found.hidden = !lines.length && !pictures;
    go.disabled = found.hidden;
    if (chosen && found.hidden) {
      results.hidden = false;
      results.replaceChildren(element("p", "This PDF has no document details to remove."));
    }
  },
});

async function remove() {
  const chosen = pdf.current;
  if (!chosen) return;
  reset();
  const controller = new AbortController();
  active = controller;
  const name = editedName(chosen.file.name, "clean");
  const row = resultRow(results, `Removing details from ${chosen.file.name}…`, links, controller);
  go.disabled = true;
  try {
    const request: RemoveDetailsRequest = { file: chosen.file, thumbnails: thumbsBox.checked };
    const reply = await runTask<PdfReply>(pdfWorker(), "removeDetails", request, { signal: controller.signal });
    row.done(name, reply.blob, reply.pages, reply.milliseconds);
  } catch (error) {
    if (!controller.signal.aborted) row.fail(error);
  } finally {
    if (active === controller) active = undefined;
    go.disabled = !pdf.current;
  }
}

thumbsBox.addEventListener("change", reset);
go.addEventListener("click", () => void remove());
window.addEventListener("pagehide", (event) => {
  if (!event.persisted) {
    reset();
    stopPdfWorker();
  }
});
