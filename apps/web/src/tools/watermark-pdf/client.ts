import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { editedName } from "../../lib/pdf-pages";
import { isPlainText } from "../../lib/pdf-stamp";
import type { MarkSpot } from "../../lib/pdf-watermark";
import { element, pdfWorker, resultRow, stopPdfWorker } from "../shared/pdf-client";
import { showResultPage, stopPdfRenderWorker } from "../shared/pdf-preview";
import { singlePdf } from "../shared/single-pdf";
import type { MarkedReply, WatermarkRequest } from "../../workers/pdfedit";

const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const info = $("#pdf-file");
const kind = $<HTMLSelectElement>("#mark-kind");
const text = $<HTMLInputElement>("#mark-text");
const size = $<HTMLInputElement>("#mark-size");
const colour = $<HTMLSelectElement>("#mark-colour");
const ownColour = $<HTMLInputElement>("#mark-own-colour");
const picture = $<HTMLInputElement>("#mark-picture");
const share = $<HTMLSelectElement>("#mark-share");
const spot = $<HTMLSelectElement>("#mark-spot");
const angle = $<HTMLSelectElement>("#mark-angle");
const opacity = $<HTMLSelectElement>("#mark-opacity");
const tiled = $<HTMLInputElement>("#mark-tiled");
const pages = $<HTMLInputElement>("#mark-pages");
const go = $<HTMLButtonElement>("#watermark-go");
const status = $("#watermark-status");
const results = $("#watermark-results");
const preview = $("#watermark-preview");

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

/** What is still missing before the watermark can be added, or "". */
function missing() {
  if (kind.value === "picture") return picture.files?.[0] ? "" : "Choose a picture for the watermark.";
  if (!text.value.trim()) return "Type the watermark text.";
  if (!(size.valueAsNumber >= 6 && size.valueAsNumber <= 200)) return "Choose a text size from 6 to 200.";
  return "";
}

function refresh() {
  const usePicture = kind.value === "picture";
  $("#mark-text-fields").hidden = usePicture;
  $("#mark-picture-fields").hidden = !usePicture;
  $("#mark-own-colour-field").hidden = colour.value !== "own";
  $("#mark-script-note").hidden = usePicture || isPlainText(text.value.trim());
  // A repeated mark covers the whole page, so there is no place to choose.
  $("#mark-spot-field").hidden = tiled.checked;
  const problem = missing();
  status.textContent = pdf.current ? problem : "";
  go.disabled = !pdf.current || Boolean(problem) || Boolean(active);
}

async function addWatermark() {
  const chosen = pdf.current;
  if (!chosen || missing()) return;
  reset();
  const controller = new AbortController();
  active = controller;
  refresh();
  const name = editedName(chosen.file.name, "watermarked");
  const row = resultRow(results, `Adding the watermark to ${chosen.file.name}…`, links, controller);
  const mark: WatermarkRequest["mark"] = kind.value === "picture"
    ? { kind: "picture", file: picture.files![0], share: Number(share.value) }
    : { kind: "text", text: text.value, size: size.valueAsNumber, colour: colour.value === "own" ? ownColour.value : colour.value };
  try {
    const reply = await runTask<MarkedReply>(pdfWorker(), "watermark", {
      file: chosen.file, pages: pages.value, mark,
      options: { spot: spot.value as MarkSpot, tiled: tiled.checked, angle: Number(angle.value), opacity: Number(opacity.value) },
    } satisfies WatermarkRequest, { signal: controller.signal, onProgress: (value) => { row.progress.value = value; } });
    row.done(name, reply.blob, reply.pages, reply.milliseconds);
    row.row.append(element("p", reply.marked === reply.pages
      ? "The watermark is on every page."
      : `The watermark is on ${reply.marked} of ${reply.pages} pages.`));
    await showResultPage(preview, reply.blob, controller.signal);
  } catch (error) {
    if (!controller.signal.aborted) row.fail(error);
  } finally {
    if (active === controller) active = undefined;
    refresh();
  }
}

const pdf = singlePdf("/watermark-pdf", info, () => {
  reset();
  refresh();
});
for (const control of [kind, text, size, colour, ownColour, picture, share, spot, angle, opacity, tiled, pages]) {
  control.addEventListener("input", refresh);
  control.addEventListener("change", refresh);
}
go.addEventListener("click", () => void addWatermark());
refresh();
window.addEventListener("pagehide", (event) => {
  if (!event.persisted) {
    reset();
    stopPdfWorker();
    stopPdfRenderWorker();
  }
});
