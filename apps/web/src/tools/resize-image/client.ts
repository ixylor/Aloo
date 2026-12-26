import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { formatBytes } from "../../lib/format";
import { takeFile } from "../../lib/saved-data";
import { maxFiles } from "../compress-image/types";
import { imageWorker, listenForImages } from "../shared/image-client";
import { imageDownloads } from "../shared/image-downloads";
import { maxSide, sizeMessage, validPixels, type Dimensions, type ResizeSource } from "./settings";

const settings = document.querySelector<HTMLElement>("#resize-settings")!;
const width = document.querySelector<HTMLInputElement>("#resize-width")!;
const height = document.querySelector<HTMLInputElement>("#resize-height")!;
const dpi = document.querySelector<HTMLInputElement>("#resize-dpi")!;
const percent = document.querySelector<HTMLInputElement>("#resize-percent")!;
const lock = document.querySelector<HTMLInputElement>("#resize-lock")!;
const results = document.querySelector<HTMLElement>("#image-results")!;
const status = document.querySelector<HTMLElement>("#image-status")!;
const warning = document.querySelector<HTMLElement>("#resize-warning")!;
const worker = imageWorker();
const downloads = imageDownloads(worker, status, () => active?.signal);

type Selection = { file: File; source: ResizeSource } | { file: File; error: string };
let files: Selection[] = [];
let inspecting: AbortController | undefined;
let active: AbortController | undefined;
let resizing = false;
let timer: ReturnType<typeof setTimeout>;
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
  clearTimeout(timer);
  active?.abort();
  if (resizing) worker.stop();
  resizing = false;
  active = undefined;
  downloads.reset();
}

function refresh() {
  stopResize();
  const source = files.find((item) => "source" in item);
  if (source && "source" in source) syncProportions(source.source);
  results.replaceChildren();
  results.hidden = !files.length;
  warning.hidden = true;
  let invalid = false;
  const jobs = files.flatMap((item) => {
    const row = document.createElement("article");
    row.className = "result";
    const message = document.createElement("p");
    message.textContent = item.file.name;
    row.append(message);
    results.append(row);
    if ("error" in item) {
      row.dataset.state = "error";
      message.textContent += ` — ${item.error}`;
      return [];
    }
    const dimensions = outputSize(item.source);
    if (!validPixels(dimensions) || (mode === "cm" && !(dpi.valueAsNumber > 0))) {
      invalid = true;
      row.dataset.state = "error";
      message.textContent += ` — ${sizeMessage}`;
      return [];
    }
    const { width, height } = dimensions;
    if (width > item.source.width || height > item.source.height) warning.hidden = false;
    const stem = item.file.name.replace(/\.[^.]+$/, "") || "image";
    const extension = item.source.extension === "jpg" && /\.jpeg$/i.test(item.file.name) ? "jpeg" : item.source.extension;
    const name = `${stem}-${width}x${height}.${extension}`;
    message.textContent = `${width} × ${height} · ${name}`;
    const progress = document.createElement("progress");
    progress.setAttribute("aria-label", `Preparing ${item.file.name}`);
    row.append(progress);
    return [{ file: item.file, dimensions, name, row, message, progress }];
  });
  const note = lock.checked && mode !== "percent" && files.length > 1
    ? ` Each image keeps its proportions using the same ${axis}.`
    : "";
  status.textContent = inspecting ? "Opening images…" : invalid ? sizeMessage : (selectionNote + note).trim();
  if (!jobs.length) return;

  const controller = new AbortController();
  active = controller;
  timer = setTimeout(async () => {
    resizing = true;
    const { signal } = controller;
    for (const { file, dimensions, name, row, message, progress } of jobs) {
      try {
        const blob = await runTask<Blob>(worker.start(), "resize", { file, ...dimensions }, { signal });
        if (signal.aborted) return;
        row.dataset.state = "done";
        message.textContent += ` · ${formatBytes(blob.size)}`;
        row.append(downloads.add(blob, name));
      } catch (error) {
        if (signal.aborted) return;
        row.dataset.state = "error";
        message.textContent += ` — ${error instanceof Error ? error.message : "Could not resize this image."}`;
      }
      progress.remove();
    }
    resizing = false;
    downloads.finish();
  }, 250);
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
    if (!edited.size || (!edited.has(width) && !width.value)) width.value = String(inputUnits(first.source.width));
    if (!edited.size || (!edited.has(height) && !height.value)) height.value = String(inputUnits(first.source.height));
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
