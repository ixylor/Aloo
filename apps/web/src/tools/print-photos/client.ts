import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { maxPhotos, type PrintLayout } from "../../lib/print-photos";
import { photoSizes } from "../../lib/photo-sheet";
import { papers } from "../../lib/print-sheet";
import { photoWorker } from "../shared/photo-worker";
import { sheetOutput } from "../shared/sheet-output";
import { ownSize, sheetPaper } from "../shared/sheet-paper";
import { sheetPhotos } from "../shared/sheet-photos";
import type { SheetOutput } from "../shared/sheet-types";
import { planPrintPhotos, type PrintRequest } from "./types";

const settings = document.querySelector<HTMLFieldSetElement>("#photos-settings")!;
const layout = document.querySelector<HTMLSelectElement>("#photos-layout")!;
const exactSize = document.querySelector<HTMLLabelElement>("#photos-exact-size")!;
const photoSize = document.querySelector<HTMLSelectElement>("#photos-size")!;
const ownPhoto = document.querySelector<HTMLElement>("#photos-own-size")!;
const fit = document.querySelector<HTMLSelectElement>("#photos-fit")!;
const gap = document.querySelector<HTMLInputElement>("#photos-gap")!;
const monochrome = document.querySelector<HTMLInputElement>("#photos-monochrome")!;
const result = document.querySelector<HTMLElement>("#photos-result")!;
const status = document.querySelector<HTMLElement>("#photos-status")!;
const progress = document.querySelector<HTMLProgressElement>("#photos-progress")!;
const worker = photoWorker(() => new Worker(new URL("../../workers/print-photos.ts", import.meta.url), { type: "module" }));
const output = sheetOutput({
  preview: document.querySelector<HTMLImageElement>("#photos-preview")!,
  print: document.querySelector<HTMLButtonElement>("#photos-print-button")!,
  jpg: document.querySelector<HTMLButtonElement>("#photos-jpg")!,
  pdf: document.querySelector<HTMLButtonElement>("#photos-pdf")!,
  actionStatus: document.querySelector<HTMLElement>("#photos-action-status")!,
  startWorker: worker.start,
  filename: "photos",
});
const paperSettings = sheetPaper("photos");
const intake = sheetPhotos({
  prefix: "photos", route: "/print-photos", limit: maxPhotos,
  limitMessage: "Choose up to 100 photos. Remove a photo to add another.",
  startWorker: worker.start, makePhoto: (photo) => photo, changed: refresh,
});
let timer: ReturnType<typeof setTimeout>;
let preparing: AbortController | undefined;

function requestPhotos(): PrintRequest {
  const paper = paperSettings.size;
  const selectedLayout = layout.value === "size" ? "size" : Number(layout.value) as PrintLayout;
  const sizes = { "4x6": papers["4x6"], "5x7": papers["5x7"], passport: photoSizes.passport };
  const size = selectedLayout !== "size" ? undefined : photoSize.value === "own" ? ownSize(ownPhoto)
    : sizes[photoSize.value as keyof typeof sizes];
  // An exact photo can cover the paper when the printer supports edge-to-edge printing.
  const fullPaper = size && Math.min(size.width, size.height) === Math.min(paper.width, paper.height) &&
    Math.max(size.width, size.height) === Math.max(paper.width, paper.height);
  const margin = fullPaper ? 0 : paperSettings.preset === "a4" ? 5 : 3;
  const photos = intake.photos.map(({ file, size, copies }) => ({ file, ...size, copies: copies.valueAsNumber }));
  return { photos, paper, options: { layout: selectedLayout, size, margin, gap: gap.valueAsNumber,
    fit: fit.value === "fill" ? "fill" : "whole" }, monochrome: monochrome.checked };
}

function clearResult() {
  clearTimeout(timer);
  preparing?.abort();
  output.clear();
  status.textContent = "";
  progress.hidden = true;
  delete result.dataset.state;
}

function showError(error: unknown) {
  status.textContent = (error as Error).message;
  result.dataset.state = "error";
}

function refresh() {
  clearResult();
  result.hidden = !intake.photos.length;
  if (result.hidden || intake.loading) return;
  try {
    const request = requestPhotos();
    const { pages } = planPrintPhotos(request);
    const total = pages.reduce((count, page) => count + page.length, 0);
    const summary = `${total} ${total === 1 ? "photo" : "photos"} on ${pages.length} ${pages.length === 1 ? "page" : "pages"}`;
    timer = setTimeout(() => void prepare(request, summary), 160);
  } catch (error) {
    showError(error);
  }
}

async function prepare(request: PrintRequest, summary: string) {
  preparing = new AbortController();
  const { signal } = preparing;
  progress.value = 0;
  progress.hidden = false;
  try {
    const sheets = await runTask<SheetOutput>(worker.start(), "render", request, {
      signal, onProgress: (value) => { progress.value = value; },
    });
    if (signal.aborted) return;
    output.show(sheets);
    status.textContent = summary;
    result.dataset.state = "done";
  } catch (error) {
    if (!signal.aborted) showError(error);
  } finally {
    if (!signal.aborted) progress.hidden = true;
  }
}

settings.addEventListener("input", () => {
  exactSize.hidden = layout.value !== "size";
  ownPhoto.hidden = exactSize.hidden || photoSize.value !== "own";
  paperSettings.update();
  refresh();
});

window.addEventListener("pagehide", (event) => {
  if (event.persisted) return;
  intake.stop();
  clearResult();
  worker.stop();
});
