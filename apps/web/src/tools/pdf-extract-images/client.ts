import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { formatBytes } from "../../lib/format";
import { element, pdfWorker, resultRow, seconds, stopPdfWorker } from "../shared/pdf-client";
import { singlePdf } from "../shared/single-pdf";
import type { PicturesReply, PicturesRequest } from "../../workers/pdfedit";

const info = document.querySelector<HTMLElement>("#pdf-file")!;
const options = document.querySelector<HTMLFieldSetElement>("#pictures-options")!;
const tiny = document.querySelector<HTMLInputElement>("#pictures-tiny")!;
const zipChoice = document.querySelector<HTMLSelectElement>("#pictures-zip")!;
const go = document.querySelector<HTMLButtonElement>("#pictures-go")!;
const status = document.querySelector<HTMLElement>("#pictures-status")!;
const results = document.querySelector<HTMLElement>("#pictures-results")!;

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

const count = (n: number) => `${n} ${n === 1 ? "picture" : "pictures"}`;

async function save() {
  const chosen = pdf.current;
  if (!chosen) return;
  reset();
  const controller = new AbortController();
  active = controller;
  const row = resultRow(results, `Finding pictures in ${chosen.file.name}…`, links, controller);
  go.disabled = true;
  try {
    const reply = await runTask<PicturesReply>(pdfWorker(), "pictures",
      { file: chosen.file, includeTiny: tiny.checked, zip: zipChoice.value === "zip" } satisfies PicturesRequest,
      { signal: controller.signal, onProgress(value) { row.progress.value = value; } });
    row.progress.remove();
    const line = row.row.querySelector("p")!;
    const saved = reply.zip ? undefined : reply.files.length;
    if (reply.zip) {
      row.row.dataset.state = "done";
      line.replaceChildren(element("strong", reply.zip.name), ` · ${formatBytes(reply.zip.blob.size)} · made in ${seconds(reply.milliseconds)} s`);
      row.row.append(row.link(reply.zip.name, reply.zip.blob));
    } else if (saved) {
      row.row.dataset.state = "done";
      line.replaceChildren(element("strong", count(saved)), ` · made in ${seconds(reply.milliseconds)} s`);
      const list = element("ol");
      for (const file of reply.files) {
        const item = element("li");
        item.append(row.link(file.name, file.blob), element("small", `${file.width} × ${file.height} px · ${formatBytes(file.blob.size)}`));
        list.append(item);
      }
      row.row.append(list);
    } else {
      row.row.dataset.state = "error";
      line.textContent = reply.skipped || reply.tiny ? "No pictures could be saved from this PDF." : "This PDF has no pictures. Its pages may be text and drawings only.";
    }
    const notes: string[] = [];
    if (reply.tiny) notes.push(`${count(reply.tiny)} under 16 pixels ${reply.tiny === 1 ? "was" : "were"} left out. Tick “Include tiny pictures” to save ${reply.tiny === 1 ? "it" : "them"} too.`);
    if (reply.skippedText) notes.push(reply.skippedText);
    for (const note of notes) row.row.append(element("p", note));
  } catch (error) {
    if (!controller.signal.aborted) row.fail(error);
  } finally {
    if (active === controller) active = undefined;
    go.disabled = !pdf.current;
  }
}

const pdf = singlePdf("/pdf-extract-images", info, (chosen) => {
  reset();
  go.disabled = !chosen;
});
options.addEventListener("input", reset);
go.addEventListener("click", () => void save());
window.addEventListener("pagehide", (event) => {
  if (!event.persisted) {
    reset();
    stopPdfWorker();
  }
});
