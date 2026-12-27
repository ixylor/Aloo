import { setAction } from "../shared/file-steps";
import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { formatBytes } from "../../lib/format";
import { takeFile } from "../../lib/saved-data";
import { drawCropFrame, listenForCropFrame, type CropRect } from "../shared/crop-frame";
import { imageWorker, listenForImages } from "../shared/image-client";
import { editedImageName, imageDownloadLinks } from "../shared/image-downloads";
import type { ResizeSource } from "../resize-image/settings";

type Preview = ResizeSource & { blob: Blob };
const settings = document.querySelector<HTMLFieldSetElement>("#crop-settings")!;
const frame = document.querySelector<HTMLButtonElement>("#crop-frame")!;
const preview = document.querySelector<HTMLImageElement>("#crop-preview img")!;
const status = document.querySelector<HTMLElement>("#image-status")!;
const result = document.querySelector<HTMLElement>("#crop-result")!;
const presets = [...settings.querySelectorAll<HTMLButtonElement>("[data-ratio]")];
const fields = [...settings.querySelectorAll<HTMLInputElement>("input")];
const worker = imageWorker();
const downloads = imageDownloadLinks();

let source: Preview | undefined;
let file: File | undefined;
let selection: AbortController | undefined;
let previewUrl: string | undefined;
let ratio: number[] = [];
let box: CropRect;
let revision = 0;
let pending = Promise.resolve();

function clamp(value: number, max: number, min = 0) {
  return Math.max(min, Math.min(max, Math.round(value)));
}

function fitRatio(units: number, maxWidth: number, maxHeight: number) {
  const [w, h] = ratio;
  const limit = Math.min(maxWidth / w, maxHeight / h);
  const scale = limit < 1 ? limit : clamp(units, Math.floor(limit), 1);
  return { width: clamp(w * scale, maxWidth, 1), height: clamp(h * scale, maxHeight, 1) };
}

function centered(image: ResizeSource) {
  const { width, height } = ratio.length
    ? fitRatio(Infinity, image.width, image.height)
    : { width: clamp(image.width * .9, image.width, 1), height: clamp(image.height * .9, image.height, 1) };
  return { x: Math.floor((image.width - width) / 2), y: Math.floor((image.height - height) / 2), width, height };
}

function clearResult() {
  revision++;
  setAction();
  downloads.reset();
  result.replaceChildren();
  result.hidden = true;
}

function showError(error: unknown) {
  result.dataset.state = "error";
  result.textContent = error instanceof Error ? error.message : "Could not crop this image.";
  result.hidden = false;
}

function scheduleCrop() {
  if (!file || !source || !selection) return;
  const version = revision;
  const image = source;
  const original = file;
  const area = box;
  const isCurrent = () => version === revision;
  setAction((signal) => {
    signal.addEventListener("abort", () => { result.hidden = true; }, { once: true });
    // Wait for an in-progress encode to finish before allocating another canvas.
    pending = pending.then(async () => {
      if (signal.aborted || !isCurrent()) return;
      const progress = document.createElement("progress");
      progress.setAttribute("aria-label", "Cropping image");
      delete result.dataset.state;
      result.replaceChildren(progress);
      result.hidden = false;
      try {
        if (!worker.current) await runTask(worker.start(), "openCrop", original, { signal });
        if (signal.aborted || !isCurrent()) return;
        const blob = await runTask<Blob>(worker.start(), "saveCrop", area, { signal });
        if (signal.aborted || !isCurrent()) return;
        const summary = document.createElement("p");
        summary.textContent = `${area.width} × ${area.height} px · ${formatBytes(blob.size)}`;
        result.dataset.state = "done";
        result.replaceChildren(summary, downloads.add(blob, editedImageName(original, "cropped", image.extension)));
      } catch (error) {
        if (!signal.aborted && isCurrent()) showError(error);
      }
    });
    return pending;
  });
}

function update(next: CropRect, renderDownload = true) {
  if (!source) return;
  box = next;
  drawCropFrame(frame, box, source);
  for (const field of fields) {
    // Never rewrite the box the person is typing in; it is corrected when they leave it.
    if (field === document.activeElement) continue;
    const value = box[field.name as keyof CropRect];
    if (field.valueAsNumber !== value) field.value = String(value);
  }
  clearResult();
  if (renderDownload) scheduleCrop();
}

for (const preset of presets) {
  preset.addEventListener("click", () => {
    if (!source) return;
    const value = preset.dataset.ratio!;
    ratio = value ? value.split(":").map(Number) : [];
    for (const field of fields) {
      // Steps count from min, so min = step keeps every value on the ratio grid.
      if (field.name === "width") field.step = field.min = String(ratio[0] ?? 1);
      if (field.name === "height") field.step = field.min = String(ratio[1] ?? 1);
    }
    for (const button of presets) button.setAttribute("aria-pressed", String(button === preset));
    update(ratio.length ? centered(source) : box);
  });
}

function move(start: CropRect, dx: number, dy: number, image: ResizeSource) {
  return { ...start, x: clamp(start.x + dx, image.width - start.width), y: clamp(start.y + dy, image.height - start.height) };
}

function resize(start: CropRect, width: number, height: number, image: ResizeSource, units: number) {
  const maxWidth = image.width - start.x;
  const maxHeight = image.height - start.y;
  const size = ratio.length ? fitRatio(units, maxWidth, maxHeight)
    : { width: clamp(width, maxWidth, 1), height: clamp(height, maxHeight, 1) };
  return { ...start, ...size };
}

for (const field of fields) {
  field.addEventListener("input", () => {
    if (!source) return;
    const value = field.valueAsNumber;
    if (!Number.isFinite(value)) {
      clearResult();
      return;
    }
    const name = field.name as keyof CropRect;
    if (name === "x" || name === "y") {
      update(move({ ...box, [name]: value }, 0, 0, source));
    } else {
      const [w, h] = ratio;
      update(resize(box, name === "width" ? value : box.width, name === "height" ? value : box.height,
        source, value / (name === "width" ? w : h)));
    }
  });
  field.addEventListener("blur", () => {
    if (!source) return;
    const value = box[field.name as keyof CropRect];
    if (field.valueAsNumber !== value) field.value = String(value);
  });
}

let dragged = false;
listenForCropFrame(frame, (event) => {
  if (!source || !preview.clientWidth || !preview.clientHeight) return;
  const start = box;
  const image = source;
  const resizeBox = event.target !== frame;
  const scaleX = image.width / preview.clientWidth;
  const scaleY = image.height / preview.clientHeight;
  dragged = false;
  return (dx, dy) => {
    if (source !== image) return;
    dx *= scaleX;
    dy *= scaleY;
    const [w, h] = ratio;
    const units = ((start.width + dx) * w + (start.height + dy) * h) / (w * w + h * h);
    const next = resizeBox ? resize(start, start.width + dx, start.height + dy, image, units) : move(start, dx, dy, image);
    if (next.x === box.x && next.y === box.y && next.width === box.width && next.height === box.height) return;
    dragged = true;
    update(next, false);
  };
}, () => {
  if (dragged) scheduleCrop();
}, (dx, dy, shift) => {
  if (!source) return;
  const step = shift ? 10 : 1;
  update(move(box, dx * step, dy * step, source));
});

function releasePreview() {
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = undefined;
  preview.removeAttribute("src");
}

async function add(files: FileList | File[]) {
  const original = files[0];
  if (!original) return;
  const note = files.length > 1 ? `Using the first file, ${original.name}.` : original.name;
  file = original;
  source = undefined;
  settings.hidden = true;
  dragged = false;
  selection?.abort();
  clearResult();
  worker.stop();
  pending = Promise.resolve();
  releasePreview();
  status.textContent = `Opening ${original.name}…`;

  selection = new AbortController();
  const { signal } = selection;
  try {
    const image = await runTask<Preview>(worker.start(), "openCrop", original, { signal });
    if (signal.aborted) return;
    source = image;
    previewUrl = URL.createObjectURL(image.blob);
    preview.src = previewUrl;
    preview.width = image.width;
    preview.height = image.height;
    settings.hidden = false;
    status.textContent = note;
    update(centered(image));
  } catch (error) {
    if (signal.aborted) return;
    status.textContent = "";
    showError(error);
  }
}

listenForImages(add);
takeFile("/crop-image").then((incoming) => {
  if (incoming && !file) return add([incoming]);
}).catch(() => {
  if (!file) status.textContent = "Could not check for a file from the homepage. You can add it here.";
});
window.addEventListener("pagehide", (event) => {
  if (event.persisted) return;
  selection?.abort();
  clearResult();
  worker.stop();
  releasePreview();
});
