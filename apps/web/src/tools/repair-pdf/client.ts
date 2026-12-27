import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { editedName } from "../../lib/pdf-pages";
import { element, pdfWorker, resultRow, stopPdfWorker } from "../shared/pdf-client";
import { nameAndSize, onePdf } from "../shared/single-pdf";
import type { FileRequest, RepairReply } from "../../workers/pdfedit";

const info = document.querySelector<HTMLElement>("#pdf-file")!;
const go = document.querySelector<HTMLButtonElement>("#repair-go")!;
const results = document.querySelector<HTMLElement>("#repair-results")!;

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

/** What was fixed, in plain words. */
function repairNote(reply: Pick<RepairReply, "index" | "other">) {
  if (reply.index && reply.other) return "The file's index was damaged and has been rebuilt. Other damaged parts were fixed or left out.";
  if (reply.index) return "The file's index was damaged and has been rebuilt.";
  if (reply.other) return "Damaged parts of the file were fixed or left out.";
  return "No damage was found. The PDF has been saved again cleanly.";
}

// A damaged file may not open at all, so it is only read when Repair is pressed.
const pdf = onePdf("/repair-pdf", info, {
  reading: "",
  check: async () => true,
  show: (file) => nameAndSize(file),
  onChange(chosen) {
    reset();
    go.disabled = !chosen;
  },
});

async function repair() {
  const chosen = pdf.current;
  if (!chosen) return;
  reset();
  const controller = new AbortController();
  active = controller;
  const name = editedName(chosen.file.name, "repaired");
  const row = resultRow(results, `Repairing ${chosen.file.name}…`, links, controller);
  go.disabled = true;
  try {
    const reply = await runTask<RepairReply>(pdfWorker(), "repair", { file: chosen.file } satisfies FileRequest, { signal: controller.signal });
    row.done(name, reply.blob, reply.pages, reply.milliseconds);
    row.row.insertBefore(element("p", repairNote(reply)), row.row.lastElementChild);
  } catch (error) {
    if (!controller.signal.aborted) row.fail(error);
  } finally {
    if (active === controller) active = undefined;
    go.disabled = !pdf.current;
  }
}

go.addEventListener("click", () => void repair());
window.addEventListener("pagehide", (event) => {
  if (!event.persisted) {
    reset();
    stopPdfWorker();
  }
});
