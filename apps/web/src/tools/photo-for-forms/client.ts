import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { formPresets } from "../../lib/form-presets";
import { takeFile } from "../../lib/saved-data";
import { imageWorker, listenForImages } from "../shared/image-client";
import { cropRect, photoLimits, type PhotoPreview, type PhotoResult, type PhotoSettings, type Position } from "./settings";

const preset = document.querySelector<HTMLSelectElement>("#photo-preset")!;
const custom = document.querySelector<HTMLElement>("#photo-custom")!;
const note = document.querySelector<HTMLElement>("#photo-note")!;
const width = document.querySelector<HTMLInputElement>("#photo-width")!;
const height = document.querySelector<HTMLInputElement>("#photo-height")!;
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
const worker = imageWorker();

let file: File | undefined;
let photo: PhotoPreview | undefined;
let opening: AbortController | undefined;
let preparing: AbortController | undefined;
let timer: ReturnType<typeof setTimeout>;
let previewUrl: string | undefined;
let outputUrl: string | undefined;
let position: Position = { x: 0.5, y: 1 / 3 };
let drag: { id: number; x: number; y: number; start: Position } | undefined;

function settings(): PhotoSettings {
  const selected = formPresets.find(({ id }) => id === preset.value);
  return selected
    ? { width: selected.widthPx, height: selected.heightPx, minKB: selected.minKB, maxKB: selected.maxKB }
    : { width: width.valueAsNumber, height: height.valueAsNumber, minKB: min.valueAsNumber, maxKB: max.valueAsNumber };
}

function showError(message: string) {
  output.hidden = padding.hidden = download.hidden = true;
  summary.textContent = message;
  result.dataset.state = "error";
  result.hidden = false;
}

function clearResult() {
  clearTimeout(timer);
  preparing?.abort();
  result.hidden = progress.hidden = true;
  if (outputUrl) {
    output.removeAttribute("src");
    download.removeAttribute("href");
    URL.revokeObjectURL(outputUrl);
    outputUrl = undefined;
  }
}

function updateFrame(options: PhotoSettings) {
  if (!photo) return;
  const box = cropRect(photo.width, photo.height, options, position);
  warning.hidden = Math.round(box.width) >= options.width && Math.round(box.height) >= options.height;
  frame.style.left = `${box.x / photo.width * 100}%`;
  frame.style.top = `${box.y / photo.height * 100}%`;
  frame.style.width = `${box.width / photo.width * 100}%`;
  frame.style.height = `${box.height / photo.height * 100}%`;
  crop.hidden = false;
}

function refresh(delay = 0) {
  clearResult();
  if (!photo || !file) return;
  const options = settings();
  try {
    photoLimits(options);
  } catch (error) {
    warning.hidden = true;
    crop.hidden = true;
    showError((error as Error).message);
    return;
  }
  updateFrame(options);
  timer = setTimeout(prepare, delay, options, file);
}

async function prepare(options: PhotoSettings, source: File) {
  const controller = new AbortController();
  preparing = controller;
  const { signal } = controller;
  progress.value = 0;
  progress.hidden = false;
  try {
    const response = await runTask<PhotoResult>(worker.start(), "preparePhoto", {
      settings: options, position, white: white.checked,
    }, { signal, onProgress: (value) => { progress.value = value; } });
    if (signal.aborted) return;
    const { blob, hitTarget, padded } = response;
    const range = `${options.minKB}–${options.maxKB} KB`;
    const size = `${Number((blob.size / 1024).toFixed(2))} KB`;
    if (!hitTarget) {
      showError(`Could not fit this photo within ${range} at ${options.width} × ${options.height} px. The closest size was ${size}. Try a wider size range.`);
      return;
    }
    outputUrl = URL.createObjectURL(blob);
    output.src = outputUrl;
    download.href = outputUrl;
    download.download = `${source.name.replace(/\.[^.]+$/, "") || "photo"}-for-form.jpg`;
    summary.textContent = `${options.width} × ${options.height} px · ${size} · within ${range}`;
    padding.textContent = padded ? `Added padding so the file meets the ${options.minKB} KB minimum. Your photo is unchanged.` : "";
    padding.hidden = !padded;
    output.hidden = download.hidden = false;
    result.dataset.state = "done";
    result.hidden = false;
  } catch (error) {
    if (!signal.aborted) showError(error instanceof Error ? error.message : "Could not prepare this photo.");
  } finally {
    if (!signal.aborted) progress.hidden = true;
  }
}

function resetPosition() {
  const selected = formPresets.find(({ id }) => id === preset.value);
  position = { x: 0.5, y: selected?.kind === "signature" ? 0.5 : 1 / 3 };
}

async function add(selection: FileList | File[]) {
  const source = selection[0];
  if (!source) return;
  file = source;
  photo = undefined;
  drag = undefined;
  crop.hidden = true;
  warning.hidden = true;
  opening?.abort();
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
custom.addEventListener("input", () => refresh(200));
white.addEventListener("change", () => refresh());

function move(x: number, y: number) {
  const clamp = (value: number) => Math.min(1, Math.max(0, value));
  const next = { x: clamp(x), y: clamp(y) };
  if (next.x === position.x && next.y === position.y) return false;
  position = next;
  updateFrame(settings());
  return true;
}

frame.addEventListener("pointerdown", (event) => {
  if (event.button !== 0 || drag) return;
  frame.setPointerCapture(event.pointerId);
  drag = { id: event.pointerId, x: event.clientX, y: event.clientY, start: position };
});
frame.addEventListener("pointermove", (event) => {
  if (!drag || drag.id !== event.pointerId || !photo) return;
  const box = cropRect(photo.width, photo.height, settings(), position);
  const travelX = preview.clientWidth * (1 - box.width / photo.width);
  const travelY = preview.clientHeight * (1 - box.height / photo.height);
  const x = drag.start.x + (travelX > 0.01 ? (event.clientX - drag.x) / travelX : 0);
  const y = drag.start.y + (travelY > 0.01 ? (event.clientY - drag.y) / travelY : 0);
  if (move(x, y)) clearResult();
});
frame.addEventListener("lostpointercapture", (event) => {
  if (drag?.id !== event.pointerId) return;
  const moved = position !== drag.start;
  drag = undefined;
  if (moved) refresh();
});
frame.addEventListener("keydown", (event) => {
  if (!photo || drag) return;
  const directions: Record<string, [number, number]> = {
    ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
  };
  if (!Object.hasOwn(directions, event.key)) return;
  event.preventDefault();
  const [dx, dy] = directions[event.key];
  const box = cropRect(photo.width, photo.height, settings(), position);
  const step = event.shiftKey ? 0.1 : 0.02;
  if (move(position.x + (box.width < photo.width ? dx * step : 0),
    position.y + (box.height < photo.height ? dy * step : 0))) refresh(150);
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
  clearResult();
  worker.stop();
  if (previewUrl) URL.revokeObjectURL(previewUrl);
});

