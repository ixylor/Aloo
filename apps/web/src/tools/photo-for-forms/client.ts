import { setAction } from "../shared/file-steps";
import { outputFiles } from "../shared/output-file";
import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { formPresets, toPixels, type PhysicalUnit } from "../../lib/form-presets";
import { takeFile } from "../../lib/saved-data";
import { cropRect, drawCropFrame, facePosition, listenForCropFrame, type Position } from "../shared/crop-frame";
import { listenForImages } from "../shared/image-client";
import { photoWorker } from "../shared/photo-worker";
import { photoPersonFinder } from "../shared/photo-person-finder";
import { maxSide, photoLimits, type PhotoPreview, type PhotoRequest, type PhotoResult, type PhotoSettings } from "./settings";

const preset = document.querySelector<HTMLSelectElement>("#photo-preset")!;
const custom = document.querySelector<HTMLElement>("#photo-custom")!;
const note = document.querySelector<HTMLElement>("#photo-note")!;
const width = document.querySelector<HTMLInputElement>("#photo-width")!;
const height = document.querySelector<HTMLInputElement>("#photo-height")!;
const unit = document.querySelector<HTMLSelectElement>("#photo-unit")!;
const widthLabel = document.querySelector<HTMLElement>("#photo-width-label")!;
const heightLabel = document.querySelector<HTMLElement>("#photo-height-label")!;
const dpi = document.querySelector<HTMLInputElement>("#photo-dpi")!;
const dpiLabel = document.querySelector<HTMLElement>("#photo-dpi-label")!;
const pixelSize = document.querySelector<HTMLElement>("#photo-pixel-size")!;
const min = document.querySelector<HTMLInputElement>("#photo-min")!;
const max = document.querySelector<HTMLInputElement>("#photo-max")!;
const white = document.querySelector<HTMLInputElement>("#photo-white")!;
const crop = document.querySelector<HTMLElement>("#photo-crop")!;
const preview = crop.querySelector("img")!;
const frame = document.querySelector<HTMLButtonElement>("#crop-frame")!;
const status = document.querySelector<HTMLElement>("#photo-status")!;
const warning = document.querySelector<HTMLElement>("#photo-warning")!;
const progress = document.querySelector<HTMLProgressElement>("#photo-progress")!;
const result = document.querySelector<HTMLElement>("#photo-result")!;
const summary = document.querySelector<HTMLElement>("#photo-summary")!;
const output = result.querySelector("img")!;
const padding = document.querySelector<HTMLElement>("#photo-padding")!;
const download = document.querySelector<HTMLAnchorElement>("#photo-download")!;
const worker = photoWorker(() => new Worker(new URL("../../workers/photo-for-forms.ts", import.meta.url), { type: "module" }));
const finder = photoPersonFinder(worker.start);

let file: File | undefined;
let photo: PhotoPreview | undefined;
let opening: AbortController | undefined;
let preparing: AbortController | undefined;
let finding: AbortController | undefined;
let checking: AbortController | undefined;
let findError = "";
let previewUrl: string | undefined;
let outputUrl: string | undefined;
let position: Position = facePosition;
let dragged = false;

function settings(): PhotoSettings & { dpi?: number } {
  const selected = formPresets.find(({ id }) => id === preset.value);
  if (selected) return { width: selected.widthPx, height: selected.heightPx, minKB: selected.minKB, maxKB: selected.maxKB };
  const dimensions = { width: width.valueAsNumber, height: height.valueAsNumber, minKB: min.valueAsNumber, maxKB: max.valueAsNumber };
  if (unit.value === "px") return dimensions;
  if (!dpi.validity.valid) throw new Error("Enter a whole number from 1 to 65,535 DPI.");
  const density = dpi.valueAsNumber;
  const physical = unit.value as PhysicalUnit;
  dimensions.width = toPixels(dimensions.width, physical, density);
  dimensions.height = toPixels(dimensions.height, physical, density);
  return { ...dimensions, dpi: density };
}

function showError(message: string) {
  output.hidden = padding.hidden = download.hidden = true;
  summary.textContent = message;
  result.dataset.state = "error";
  result.hidden = false;
}

function discardDownload() {
  if (outputUrl) {
    output.removeAttribute("src");
    download.removeAttribute("href");
    URL.revokeObjectURL(outputUrl);
    outputUrl = undefined;
  }
}

function clearResult() {
  checking?.abort();
  setAction();
  preparing?.abort();
  progress.hidden = true;
  result.hidden = true;
  discardDownload();
}

function updateFrame(options: PhotoSettings) {
  if (!photo) return;
  const box = cropRect(photo.width, photo.height, options, position);
  warning.hidden = Math.round(box.width) >= options.width && Math.round(box.height) >= options.height;
  drawCropFrame(frame, box, photo);
  crop.hidden = false;
}

function refresh() {
  clearResult();
  if (!wantsPerson()) finder.hide();
  pixelSize.hidden = true;
  let options: ReturnType<typeof settings>;
  try {
    options = settings();
    if (options.dpi !== undefined) {
      pixelSize.textContent = `This makes ${options.width} × ${options.height} px.`;
      pixelSize.hidden = false;
    }
    if (!photo || !file) return;
    photoLimits(options);
  } catch (error) {
    warning.hidden = true;
    crop.hidden = true;
    if (photo) showError((error as Error).message);
    return;
  }
  updateFrame(options);
  const source = file;
  if (wantsPerson() && !finding) {
    const controller = new AbortController();
    checking = controller;
    const { signal } = controller;
    const request = { settings: options, position, white: true, signature: false };
    void runTask<PhotoResult["background"]>(worker.start(), "checkBackground", request, { signal }).then((background) => {
      if (!signal.aborted) showBackground(background);
    }).catch(() => {
      if (!signal.aborted) showBackground("error");
    });
  }
  setAction((signal) => {
    checking?.abort();
    return prepare(options, source, signal);
  });
}

async function prepare(options: ReturnType<typeof settings>, source: File, stop: AbortSignal) {
  const controller = new AbortController();
  preparing = controller;
  const { signal } = controller;
  stop.addEventListener("abort", () => { controller.abort(); progress.hidden = true; }, { once: true });
  progress.value = 0;
  progress.hidden = false;
  try {
    const request: PhotoRequest = { settings: options, dpi: options.dpi, position, white: white.checked, signature: isSignature() };
    const response = await runTask<PhotoResult>(worker.start(), "preparePhoto", request,
      { signal, onProgress: (value) => { progress.value = value; } });
    if (signal.aborted) return;
    const { blob, hitTarget, padded } = response;
    const range = `${options.minKB}–${options.maxKB} KB`;
    const size = `${Number((blob.size / 1024).toFixed(2))} KB`;
    discardDownload();
    outputUrl = URL.createObjectURL(blob);
    output.src = outputUrl;
    download.href = outputUrl;
    outputFiles.set(download, blob);
    download.download = `${source.name.replace(/\.[^.]+$/, "") || "photo"}-for-form.jpg`;
    summary.textContent = hitTarget
      ? `${options.width} × ${options.height} px · ${size} · within ${range}`
      : `Could not fit this photo within ${range} at ${options.width} × ${options.height} px. The closest size was ${size}. Try a wider size range.`;
    padding.textContent = padded ? `Added padding so the file meets the ${options.minKB} KB minimum. Your photo is unchanged.` : "";
    padding.hidden = !padded;
    output.hidden = download.hidden = false;
    result.dataset.state = hitTarget ? "done" : "missed";
    result.hidden = false;
    showBackground(response.background);
  } catch (error) {
    if (!signal.aborted) showError(error instanceof Error ? error.message : "Could not prepare this photo.");
  } finally {
    if (!signal.aborted) progress.hidden = true;
  }
}

function isSignature() {
  return formPresets.find(({ id }) => id === preset.value)?.kind === "signature";
}

function wantsPerson() {
  return white.checked && !isSignature();
}

function showBackground(background: PhotoResult["background"]) {
  if (!wantsPerson()) finder.hide();
  else if (finding) finder.working("The background is not plain. Finding the person…");
  else if (background === "busy") finder.show(findError || "The background is not plain.", true);
  else if (background === "error") finder.show("Could not change the background. The photo keeps its original background.", false);
  else finder.hide();
}

finder.button.addEventListener("click", async () => {
  if (!photo || finding || !wantsPerson()) return;
  const controller = new AbortController();
  finding = controller;
  findError = "";
  finder.working("The background is not plain. Finding the person…");
  try {
    await runTask(worker.start(), "findPerson", undefined, { signal: controller.signal, onProgress: finder.update });
    if (controller.signal.aborted) return;
    finding = undefined;
    if (wantsPerson()) {
      finder.hide();
      refresh();
    }
  } catch (error) {
    if (controller.signal.aborted) return;
    finding = undefined;
    findError = `${error instanceof Error ? error.message : "Could not find the person."} The photo keeps its original background.`;
    if (wantsPerson()) finder.show(findError, true);
  }
});

function resetPosition() {
  position = isSignature() ? { x: 0.5, y: 0.5 } : facePosition;
}

async function add(selection: FileList | File[]) {
  const source = selection[0];
  if (!source) return;
  file = source;
  photo = undefined;
  dragged = false;
  crop.hidden = true;
  warning.hidden = true;
  opening?.abort();
  finding?.abort();
  finding = undefined;
  findError = "";
  finder.hide();
  clearResult();
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  preview.removeAttribute("src");
  status.textContent = `Opening ${source.name}…`;

  const controller = new AbortController();
  opening = controller;
  const { signal } = controller;
  try {
    photo = await runTask<PhotoPreview>(worker.start(), "openPhoto", source, { signal });
    previewUrl = URL.createObjectURL(photo.blob);
    preview.src = previewUrl;
    status.textContent = selection.length > 1 ? `Using the first file, ${source.name}.` : source.name;
    resetPosition();
    refresh();
  } catch (error) {
    if (signal.aborted) return;
    status.textContent = "";
    showError(error instanceof Error ? error.message : "Could not open this photo.");
  }
}

preset.addEventListener("change", () => {
  const selected = formPresets.find(({ id }) => id === preset.value);
  custom.hidden = Boolean(selected);
  note.textContent = (selected ?? formPresets[0]).note;
  resetPosition();
  refresh();
});
// A usual passport photo in each unit, so changing the unit never leaves "350 cm".
const usualSize: Record<string, [string, string]> = { px: ["350", "450"], cm: ["3.5", "4.5"], mm: ["35", "45"], inch: ["1.4", "1.8"] };
custom.addEventListener("input", (event) => {
  if (event.target === unit) [width.value, height.value] = usualSize[unit.value];
  const pixels = unit.value === "px";
  const label = unit.value === "inch" ? "inches" : unit.value;
  widthLabel.textContent = `Width (${label})`;
  heightLabel.textContent = `Height (${label})`;
  dpiLabel.hidden = pixels;
  for (const input of [width, height]) {
    input.min = pixels ? "1" : "0";
    input.max = pixels ? String(maxSide) : "";
    input.step = pixels ? "1" : "any";
  }
  refresh();
});
white.addEventListener("change", () => refresh());

function move(x: number, y: number) {
  const clamp = (value: number) => Math.min(1, Math.max(0, value));
  const next = { x: clamp(x), y: clamp(y) };
  if (next.x === position.x && next.y === position.y) return false;
  position = next;
  updateFrame(settings());
  return true;
}

listenForCropFrame(frame, () => {
  if (!photo) return;
  const image = photo;
  const box = cropRect(photo.width, photo.height, settings(), position);
  const travelX = preview.clientWidth * (1 - box.width / photo.width);
  const travelY = preview.clientHeight * (1 - box.height / photo.height);
  const start = position;
  dragged = false;
  return (dx, dy) => {
    if (photo !== image) return;
    if (move(start.x + (travelX > 0.01 ? dx / travelX : 0),
      start.y + (travelY > 0.01 ? dy / travelY : 0))) {
      dragged = true;
      clearResult();
    }
  };
}, () => {
  if (dragged) refresh();
}, (dx, dy, shift) => {
  if (!photo) return;
  const box = cropRect(photo.width, photo.height, settings(), position);
  const step = shift ? 0.1 : 0.02;
  if (move(position.x + (box.width < photo.width ? dx * step : 0),
    position.y + (box.height < photo.height ? dy * step : 0))) refresh();
});

listenForImages(add);
takeFile("/photo-for-forms").then((incoming) => {
  if (incoming && !file) return add([incoming]);
}).catch(() => {
  if (!file) status.textContent = "Could not check for a file from the homepage. You can add it here.";
});

window.addEventListener("pagehide", (event) => {
  if (event.persisted) return;
  opening?.abort();
  finding?.abort();
  clearResult();
  worker.stop();
  if (previewUrl) URL.revokeObjectURL(previewUrl);
});

