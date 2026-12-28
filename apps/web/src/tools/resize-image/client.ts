import { setAction } from "../shared/file-steps";
import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { formatBytes, parseSize } from "../../lib/format";
import { takeFile } from "../../lib/saved-data";
import { maxFiles } from "../compress-image/types";
import { imageWorker, listenForImages } from "../shared/image-client";
import { imageResult, pendingImage, runImageBatch } from "../shared/image-batch";
import { editedImageName, imageDownloads } from "../shared/image-downloads";
import { maxPixels, maxSide, sizeProblem, type Dimensions, type ResizeSource } from "./settings";

const settings = document.querySelector<HTMLElement>("#resize-settings")!;
const width = document.querySelector<HTMLInputElement>("#resize-width")!;
const height = document.querySelector<HTMLInputElement>("#resize-height")!;
const dpi = document.querySelector<HTMLInputElement>("#resize-dpi")!;
const percent = document.querySelector<HTMLInputElement>("#resize-percent")!;
const lock = document.querySelector<HTMLInputElement>("#resize-lock")!;
const smaller = document.querySelector<HTMLInputElement>("#resize-smaller")!;
const target = document.querySelector<HTMLInputElement>("#resize-target")!;
const sizes = settings.querySelectorAll<HTMLButtonElement>("[data-size]");
const results = document.querySelector<HTMLElement>("#image-results")!;
const status = document.querySelector<HTMLElement>("#image-status")!;
const warning = document.querySelector<HTMLElement>("#resize-warning")!;
const help = document.querySelector<HTMLElement>("#resize-help")!;
const noPhoto = help.textContent;
const worker = imageWorker();
const downloads = imageDownloads(worker, status, () => active?.signal);

type Selection = { file: File; source: ResizeSource } | { file: File; error: string };
let files: Selection[] = [];
let inspecting: AbortController | undefined;
let active: AbortController | undefined;
let resizing = false;
let selectionNote = "";
let mode = "pixels";
let dimensionMode = "pixels";
let axis: "width" | "height" = "width";
const edited = new Set<HTMLInputElement>();

function inputUnits(pixels: number) {
  return dimensionMode === "cm" ? Number((pixels * 2.54 / dpi.valueAsNumber).toPrecision(12)) : Math.round(pixels);
}

function updateFields() {
  settings.querySelector<HTMLElement>("#resize-dimensions")!.hidden = mode === "percent";
  settings.querySelector<HTMLElement>("#resize-percent-field")!.hidden = mode !== "percent";
  settings.querySelector<HTMLElement>("#resize-dpi-field")!.hidden = mode !== "cm";
  if (mode !== "percent" && mode !== dimensionMode) {
    const values = [width, height].map((input) => input.valueAsNumber);
    dimensionMode = mode;
    for (const [index, input] of [width, height].entries()) {
      const value = values[index];
      const cm = mode === "cm";
      input.step = cm ? "any" : "1";
      input.min = cm ? "0" : "1";
      input.max = cm ? "" : String(maxSide);
      const converted = cm ? inputUnits(value) : Math.round(value * dpi.valueAsNumber / 2.54);
      input.value = Number.isFinite(converted) ? String(converted) : "";
    }
  }
}

function syncProportions(source: ResizeSource) {
  if (!lock.checked || mode === "percent") return;
  const [from, to] = axis === "width" ? [width, height] : [height, width];
  const other = axis === "width" ? "height" : "width";
  let value = from.valueAsNumber * source[other] / source[axis];
  if (mode === "pixels") value = Math.round(value);
  to.value = Number.isFinite(value) ? String(Number(value.toPrecision(12))) : "";
}

function outputSize(source: ResizeSource): Dimensions {
  if (mode === "percent") {
    const scale = percent.valueAsNumber / 100;
    return { width: Math.round(source.width * scale), height: Math.round(source.height * scale) };
  }
  const scale = mode === "cm" ? dpi.valueAsNumber / 2.54 : 1;
  const pixels = (value: number) => mode === "cm" ? Math.round(value * scale) : value;
  const w = width.valueAsNumber;
  const h = height.valueAsNumber;
  if (lock.checked && axis === "width") {
    return { width: pixels(w), height: Math.round(w * scale * source.height / source.width) };
  }
  if (lock.checked) {
    return { width: Math.round(h * scale * source.width / source.height), height: pixels(h) };
  }
  return { width: pixels(w), height: pixels(h) };
}

function stopResize() {
  active?.abort();
  if (resizing) worker.stop();
  resizing = false;
  active = undefined;
  downloads.reset();
}

function refresh() {
  setAction();
  stopResize();
  const source = files.find((item) => "source" in item);
  if (source && "source" in source) syncProportions(source.source);
  // The reason stands beside the boxes too: on a phone the photo's own line may be off the screen.
  const refused = !source && files.find((item) => "error" in item);
  help.textContent = refused && "error" in refused ? refused.error : noPhoto;
  help.hidden = Boolean(source || inspecting) || !(lock.checked || refused);
  results.replaceChildren();
  results.hidden = !files.length;
  warning.hidden = true;
  let invalid: string | false = false;
  const targetBytes = smaller.checked ? parseSize(target.value) ?? 0 : undefined;
  const noTarget = targetBytes === 0;
  const label = targetBytes ? `Resize and compress to ${formatBytes(targetBytes)}` : "Resize";
  settings.querySelector<HTMLElement>("#resize-smaller-settings")!.hidden = !smaller.checked;
  settings.querySelector<HTMLElement>("#resize-png-note")!.hidden =
    !files.some((item) => "source" in item && item.source.extension === "png");
  target.setAttribute("aria-invalid", String(noTarget));
  for (const button of sizes) button.setAttribute("aria-pressed", String(targetBytes === parseSize(button.dataset.size!)));
  const jobs = files.flatMap((item) => {
    const result = imageResult(results, item.file.name);
    const { row, message } = result;
    if ("error" in item) {
      row.dataset.state = "error";
      message.textContent += ` — ${item.error}`;
      return [];
    }
    const dimensions = outputSize(item.source);
    const problem = sizeProblem(dimensions, mode, dpi.valueAsNumber);
    if (problem) {
      invalid = problem;
      row.dataset.state = "error";
      message.textContent += ` — ${problem}`;
      return [];
    }
    const { width, height } = dimensions;
    if (width > item.source.width || height > item.source.height) warning.hidden = false;
    const extension = targetBytes && item.source.extension === "png" ? "jpg" : item.source.extension;
    const name = editedImageName(item.file, `${width}x${height}`, extension);
    message.textContent = `${width} × ${height} · ${name}`;
    return [{ result, name, file: item.file, dimensions }];
  });
  const note = lock.checked && mode !== "percent" && files.length > 1
    ? ` Each image keeps its proportions using the same ${axis}.`
    : "";
  if (noTarget && !invalid) invalid = "Enter a target size, such as 50 KB.";
  status.textContent = inspecting ? "Opening images…" : invalid ? invalid : (selectionNote + note).trim();
  if (!jobs.length || noTarget) return setAction(undefined, label);

  setAction(async (stop) => {
    for (const { result, name, dimensions } of jobs) {
      result.message.textContent = `${dimensions.width} × ${dimensions.height} · ${name}`;
    }
    const pending = jobs.map(({ result, file, name, dimensions }) =>
      ({ ...pendingImage(result, file, name), file, dimensions }));
    active = new AbortController();
    stop.addEventListener("abort", () => {
      stopResize();
      for (const { progress } of pending) progress.remove();
      results.querySelectorAll("a.download").forEach((link) => link.remove());
    }, { once: true });
    resizing = true;
    const { signal } = active;
    await runImageBatch(pending, signal, downloads, ({ file, dimensions }) =>
      runTask<Blob>(worker.start(), "resize", { file, ...dimensions, targetBytes }, { signal }), "Could not resize this image.",
      ({ row }, blob) => {
        if (!targetBytes || blob.size <= targetBytes) return "";
        row.dataset.state = "missed";
        return `Could not get under ${formatBytes(targetBytes)} at this width and height. This is the closest. Make the width and height smaller to get there.`;
      });
    if (!signal.aborted) resizing = false;
  }, label);
}

async function add(selection: FileList | File[]) {
  inspecting?.abort();
  stopResize();
  worker.stop();
  const controller = new AbortController();
  inspecting = controller;
  const { signal } = controller;
  files = [];
  selectionNote = selection.length > maxFiles ? `Only the first ${maxFiles} images will be processed.` : "";
  refresh();
  const batch: Selection[] = [];
  for (const file of Array.from(selection).slice(0, maxFiles)) {
    try {
      const source = await runTask<ResizeSource>(worker.start(), "inspectResize", file, { signal });
      if (signal.aborted) return;
      batch.push({ file, source });
    } catch (error) {
      if (signal.aborted) return;
      batch.push({ file, error: error instanceof Error ? error.message : "Could not open this image." });
    }
  }
  inspecting = undefined;
  files = batch;
  const first = files.find((item) => "source" in item);
  if (first && "source" in first) {
    // A photo larger than the biggest size that can be made starts at that size.
    const { width: fullWidth, height: fullHeight } = first.source;
    const scale = Math.min(1, Math.sqrt(maxPixels / (fullWidth * fullHeight)));
    const start = (side: number) => scale < 1 ? Math.floor(side * scale) - 1 : side;
    if (scale < 1 && percent.valueAsNumber === 100) percent.value = String(Math.floor(scale * 100));
    for (const [input, side] of [[width, start(fullWidth)], [height, start(fullHeight)]] as const) {
      if (edited.size && (edited.has(input) || input.value)) continue;
      input.value = String(inputUnits(side));
      // Someone already in the box is about to type: their number replaces this one.
      if (document.activeElement === input) input.select();
    }
  }
  refresh();
}

settings.addEventListener("input", (event) => {
  const input = event.target as HTMLInputElement;
  if (input.name === "resize-mode") {
    mode = input.value;
    updateFields();
  } else if (input === width || input === height) {
    axis = input === width ? "width" : "height";
    edited.add(input);
  }
  refresh();
});

for (const button of sizes) button.addEventListener("click", () => {
  target.value = button.dataset.size!;
  refresh();
});

listenForImages(add);
takeFile("/resize-image").then((file) => {
  if (file && !inspecting && !files.length) void add([file]);
}).catch(() => {
  if (!inspecting && !files.length) status.textContent = "Could not check for a file from the homepage. You can add it here.";
});
window.addEventListener("pagehide", (event) => {
  if (event.persisted) return;
  inspecting?.abort();
  stopResize();
  worker.stop();
});
