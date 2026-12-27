import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { editedName } from "../../lib/pdf-pages";
import {
  boxOf, clampBox, fromMm, marginsOf, moveBox, noMargins, toMm, type Box, type Margins, type Size,
} from "../../lib/pdf-crop";
import { element, pdfWorker, resultRow, stopPdfWorker } from "../shared/pdf-client";
import { drawPage, showResultPage, stopPdfRenderWorker } from "../shared/pdf-preview";
import { singlePdf } from "../shared/single-pdf";
import type { CropRequest, MarkedReply, PageSizesReply } from "../../workers/pdfedit";

const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const info = $("#pdf-file");
const stage = $("#crop-stage");
const canvas = stage.querySelector("canvas")!;
const frame = $("#crop-frame");
const handle = frame.querySelector<HTMLElement>(".crop-handle")!;
const pageField = $("#crop-page-field");
const pageInput = $<HTMLInputElement>("#crop-page");
const sides = (["top", "right", "bottom", "left"] as const).map((side) => ({ side, input: $<HTMLInputElement>(`#crop-${side}`) }));
const go = $<HTMLButtonElement>("#crop-go");
const status = $("#crop-status");
const results = $("#crop-results");
const preview = $("#crop-preview");

// The box is placed with a rule of its own, as the page's styles allow no inline styles.
const frameRule = new CSSStyleSheet();
document.adoptedStyleSheets = [...document.adoptedStyleSheets, frameRule];

let links: string[] = [];
let active: AbortController | undefined;
let drawing: AbortController | undefined;
let sizes: Size[] = [];
let shownPage = 0;
let box: Box | undefined;

const onePage = () => document.querySelector<HTMLInputElement>('input[name="crop-which"]:checked')?.value === "one";
const size = () => sizes[shownPage];

function reset() {
  active?.abort();
  active = undefined;
  for (const url of links) URL.revokeObjectURL(url);
  links = [];
  results.hidden = true;
  results.replaceChildren();
  preview.hidden = true;
}

function typedMargins(): Margins | undefined {
  const values = sides.map(({ input }) => input.valueAsNumber);
  if (!values.every((value) => Number.isFinite(value) && value >= 0)) return undefined;
  const [top, right, bottom, left] = values.map(fromMm);
  return { top, right, bottom, left };
}

function paint() {
  const page = size();
  if (!box || !page) return;
  const percent = (value: number, whole: number) => `${(value / whole * 100).toFixed(3)}%`;
  frameRule.replaceSync(`#crop-frame { inset: auto; left: ${percent(box.x0, page.width)}; top: ${percent(box.y0, page.height)};`
    + ` width: ${percent(box.x1 - box.x0, page.width)}; height: ${percent(box.y1 - box.y0, page.height)} }`);
}

function writeMargins() {
  const page = size();
  if (!box || !page) return;
  const margins = marginsOf(box, page);
  for (const { side, input } of sides) input.value = String(toMm(Math.max(0, margins[side])));
}

/** What is still missing before cropping, or "". */
function missing() {
  if (!typedMargins()) return "Margins must be 0 mm or more.";
  if (onePage()) {
    const page = pageInput.valueAsNumber;
    if (!Number.isInteger(page) || page < 1 || page > sizes.length) return `Choose a page from 1 to ${sizes.length}.`;
  }
  const page = size();
  if (!box || !page) return "";
  const margins = marginsOf(box, page);
  if (Object.values(margins).every((value) => value < 0.01)) return "Drag on the page or type the margins to choose what to cut off.";
  return "";
}

function refresh() {
  pageField.hidden = !onePage();
  const problem = pdf.current && sizes.length ? missing() : "";
  status.textContent = problem;
  go.disabled = !pdf.current || !sizes.length || Boolean(problem) || Boolean(active);
}

/** Draws the page being cropped and puts the box on it from the typed margins. */
async function showPage(file: File) {
  drawing?.abort();
  const controller = new AbortController();
  drawing = controller;
  const wanted = onePage() && Number.isInteger(pageInput.valueAsNumber) ? pageInput.valueAsNumber - 1 : 0;
  shownPage = Math.min(Math.max(0, wanted), sizes.length - 1);
  box = clampBox(boxOf(typedMargins() ?? noMargins, size()), size());
  paint();
  const drawn = await drawPage(canvas, file, shownPage, 600, controller.signal);
  if (drawing !== controller) return;
  stage.hidden = !drawn;
  refresh();
}

async function choose(file: File | undefined) {
  reset();
  sizes = [];
  box = undefined;
  stage.hidden = true;
  for (const { input } of sides) input.value = "0";
  refresh();
  if (!file) return;
  try {
    sizes = (await runTask<PageSizesReply>(pdfWorker(), "pageSizes", { file })).sizes;
    if (pdf.current?.file !== file) return;
    pageInput.max = String(sizes.length);
    await showPage(file);
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : "This PDF could not be read.";
  }
}

/** A point on the page (points from its top left corner) under the pointer. */
function pointOf(event: PointerEvent) {
  const rect = canvas.getBoundingClientRect();
  const page = size();
  return {
    x: Math.min(Math.max(0, (event.clientX - rect.left) / rect.width * page.width), page.width),
    y: Math.min(Math.max(0, (event.clientY - rect.top) / rect.height * page.height), page.height),
  };
}

let drag: { id: number; update: (x: number, y: number) => void } | undefined;
stage.addEventListener("pointerdown", (event) => {
  if (event.button !== 0 || drag || !box || !size()) return;
  event.preventDefault();
  const start = pointOf(event);
  const from = box;
  let update: (x: number, y: number) => void;
  if (event.target === handle) {
    update = (x, y) => { box = clampBox({ x0: from.x0, y0: from.y0, x1: x, y1: y }, size()); };
  } else if (event.target === frame && Object.values(marginsOf(from, size())).some((value) => value > 0.5)) {
    // Inside a box smaller than the page: move it. Over the whole page: draw a new one.
    update = (x, y) => { box = moveBox(from, x - start.x, y - start.y, size()); };
  } else {
    update = (x, y) => {
      // A click without a drag leaves the box as it was.
      if (Math.abs(x - start.x) < 2 && Math.abs(y - start.y) < 2) return;
      box = clampBox({ x0: start.x, y0: start.y, x1: x, y1: y }, size());
    };
  }
  stage.setPointerCapture(event.pointerId);
  drag = { id: event.pointerId, update };
});
stage.addEventListener("pointermove", (event) => {
  if (drag?.id !== event.pointerId) return;
  const { x, y } = pointOf(event);
  drag.update(x, y);
  paint();
  writeMargins();
  refresh();
});
stage.addEventListener("lostpointercapture", (event) => {
  if (drag?.id === event.pointerId) drag = undefined;
});

for (const { input } of sides) {
  input.addEventListener("input", () => {
    const margins = typedMargins();
    if (margins && size()) {
      box = clampBox(boxOf(margins, size()), size());
      paint();
    }
    refresh();
  });
}
for (const control of [...document.querySelectorAll<HTMLInputElement>('input[name="crop-which"]'), pageInput]) {
  control.addEventListener("change", () => {
    refresh();
    if (pdf.current && sizes.length && !missing().startsWith("Choose a page")) void showPage(pdf.current.file);
  });
}

async function crop() {
  const chosen = pdf.current;
  const page = size();
  if (!chosen || !box || !page || missing()) return;
  reset();
  const controller = new AbortController();
  active = controller;
  refresh();
  const margins = marginsOf(box, page);
  const which = onePage() ? shownPage : null;
  const name = editedName(chosen.file.name, "cropped");
  const row = resultRow(results, `Cropping ${chosen.file.name}…`, links, controller);
  try {
    const reply = await runTask<MarkedReply>(pdfWorker(), "crop", { file: chosen.file, margins, page: which } satisfies CropRequest,
      { signal: controller.signal });
    row.done(name, reply.blob, reply.pages, reply.milliseconds);
    row.row.append(element("p", which === null
      ? "Every page is cropped. The hidden edges are still in the file."
      : `Page ${which + 1} is cropped. The hidden edges are still in the file.`));
    await showResultPage(preview, reply.blob, controller.signal, which ?? 0);
  } catch (error) {
    if (!controller.signal.aborted) row.fail(error);
  } finally {
    if (active === controller) active = undefined;
    refresh();
  }
}

const pdf = singlePdf("/crop-pdf", info, (picked) => void choose(picked?.file));
go.addEventListener("click", () => void crop());
refresh();
window.addEventListener("pagehide", (event) => {
  if (!event.persisted) {
    reset();
    drawing?.abort();
    stopPdfWorker();
    stopPdfRenderWorker();
  }
});

