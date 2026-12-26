import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { formatBytes } from "../../lib/format";
import { takeFile } from "../../lib/saved-data";
import { listenForImages } from "../shared/image-client";
import { imageDownloadLinks } from "../shared/image-downloads";
import {
  coverRect, outputName,
  type BrushMode, type Fill, type MaskSourceId, type OpenResult, type Patch, type ViewResult,
} from "./settings";

const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const status = $<HTMLElement>("#bg-status");
const editor = $<HTMLElement>("#bg-editor");
const canvas = $<HTMLCanvasElement>("#bg-canvas");
const progress = $<HTMLProgressElement>("#bg-progress");
const result = $<HTMLElement>("#bg-result");
const toleranceInput = $<HTMLInputElement>("#bg-tolerance");
const smoothInput = $<HTMLInputElement>("#bg-smooth");
const colourInput = $<HTMLInputElement>("#bg-colour");
const pictureInput = $<HTMLInputElement>("#bg-picture");
const pictureLabel = $<HTMLElement>(".picture");
const beforeInput = $<HTMLInputElement>("#bg-before");
const brushSelect = $<HTMLSelectElement>("#bg-brush");
const sizeInput = $<HTMLInputElement>("#bg-size");
const undoButton = $<HTMLButtonElement>("#bg-undo");
const redoButton = $<HTMLButtonElement>("#bg-redo");
const growButton = $<HTMLButtonElement>("#bg-grow");
const shrinkButton = $<HTMLButtonElement>("#bg-shrink");
const peoplePanel = $<HTMLElement>("#bg-people");
const downloadNote = $<HTMLElement>("#bg-download");
const findButton = $<HTMLButtonElement>("#bg-find");
const engineNote = $<HTMLElement>("#bg-engine");
const draw = canvas.getContext("2d")!;
const downloads = imageDownloadLinks();

let worker: Worker | undefined;
let file: File | undefined;
let photo: OpenResult | undefined;
let original: HTMLCanvasElement | undefined;
let cutout: HTMLCanvasElement | undefined;
let backdrop: ImageBitmap | undefined;
let selection: AbortController | undefined;
// Every worker task runs in order, one after another.
let queue = Promise.resolve();
let saveTimer: ReturnType<typeof setTimeout> | undefined;
let saveVersion = 0;
let hover: { x: number; y: number } | undefined;
// Set once the person finder has worked on this page, so new photos use it straight away.
let peopleReady = false;

function startWorker() {
  if (!worker) {
    worker = new Worker(new URL("../../workers/remove-background.ts", import.meta.url), { type: "module" });
    const stop = () => { worker?.terminate(); worker = undefined; };
    worker.addEventListener("error", stop, { once: true });
    worker.addEventListener("messageerror", stop, { once: true });
  }
  return worker;
}

function task<T>(type: string, payload?: unknown, onProgress?: (value: number) => void): Promise<T> {
  const signal = selection?.signal;
  const run = queue.then(() => {
    if (!signal || signal.aborted) throw new DOMException("Stopped", "AbortError");
    return runTask<T>(startWorker(), type, payload, { signal, onProgress });
  });
  queue = run.then(() => undefined, () => undefined);
  return run;
}

const fill = () => (document.querySelector<HTMLInputElement>("[name=bg-fill]:checked")?.value ?? "transparent") as Fill;
const source = () => (document.querySelector<HTMLInputElement>("[name=bg-source]:checked")?.value ?? "plain") as MaskSourceId;

function layer(width: number, height: number) {
  const layer = document.createElement("canvas");
  layer.width = width;
  layer.height = height;
  return layer;
}

function render() {
  if (!photo || !original || !cutout) return;
  const { previewWidth: width, previewHeight: height } = photo;
  draw.clearRect(0, 0, width, height);
  if (beforeInput.checked) {
    draw.drawImage(original, 0, 0);
  } else {
    const chosen = fill();
    if (chosen === "white" || chosen === "colour") {
      draw.fillStyle = chosen === "white" ? "#fff" : colourInput.value;
      draw.fillRect(0, 0, width, height);
    } else if (chosen === "image" && backdrop) {
      const place = coverRect(backdrop.width, backdrop.height, width, height);
      draw.drawImage(backdrop, place.x, place.y, place.width, place.height);
    }
    draw.drawImage(cutout, 0, 0);
  }
  if (hover && brushSelect.value) {
    const scale = width / canvas.getBoundingClientRect().width;
    draw.beginPath();
    draw.arc(hover.x, hover.y, (sizeInput.valueAsNumber / 2) * scale, 0, 2 * Math.PI);
    draw.lineWidth = 1.5 * scale;
    draw.strokeStyle = "#fff";
    draw.stroke();
    draw.setLineDash([4 * scale, 4 * scale]);
    draw.strokeStyle = "#1a1b4b";
    draw.stroke();
    draw.setLineDash([]);
  }
}

function showError(error: unknown) {
  if (error instanceof DOMException && error.name === "AbortError") return;
  progress.hidden = true;
  result.removeAttribute("aria-busy");
  result.dataset.state = "error";
  result.textContent = error instanceof Error ? error.message : "Could not remove the background.";
  result.hidden = false;
}

function setHistory({ canUndo, canRedo }: { canUndo: boolean; canRedo: boolean }) {
  undoButton.disabled = !canUndo;
  redoButton.disabled = !canRedo;
}

function applyView(view: ViewResult) {
  cutout!.getContext("2d")!.putImageData(view.preview, 0, 0);
  setHistory(view);
  render();
  const notes = [file?.name ?? ""];
  if (source() === "people") {
    if (view.coverage < 0.01) notes.push("No person was found in this photo. Try Plain background, or paint the person back with the Keep brush.");
  } else if (!view.found) {
    notes.push("Alloo could not find one plain colour around the edges of this photo, so nothing was removed. Try a higher tolerance, or paint the background away with the Erase brush.");
  } else if (view.coverage < 0.01) {
    notes.push("Almost everything was removed. Try a lower tolerance.");
  } else if (view.coverage > 0.98) {
    notes.push("Very little was removed. Try a higher tolerance, or use the Erase brush.");
  }
  status.textContent = notes.join(" ");
  scheduleSave();
}

function applyPatch(patch: Patch | null) {
  if (!patch) return;
  cutout!.getContext("2d")!.putImageData(patch.pixels, patch.x, patch.y);
  render();
}

/** Runs a task that returns a whole new preview, with the progress bar showing meanwhile. */
async function update(type: string, payload?: unknown) {
  clearResult();
  result.setAttribute("aria-busy", "true");
  progress.hidden = false;
  try {
    applyView(await task<ViewResult>(type, payload));
  } catch (error) {
    showError(error);
  } finally {
    progress.hidden = true;
  }
}

function clearResult() {
  saveVersion++;
  clearTimeout(saveTimer);
  downloads.reset();
  result.replaceChildren();
  result.hidden = true;
  delete result.dataset.state;
}

/** Makes the download a moment after the last change. */
function scheduleSave() {
  clearResult();
  if (!photo || !file) return;
  const version = saveVersion;
  const chosen = fill();
  const name = outputName(file.name, chosen);
  result.setAttribute("aria-busy", "true");
  if (chosen === "image" && !backdrop) {
    result.removeAttribute("aria-busy");
    result.textContent = "Choose a background picture.";
    result.hidden = false;
    return;
  }
  const { width, height } = photo;
  saveTimer = setTimeout(async () => {
    try {
      const blob = await task<Blob>("save", { fill: chosen, colour: colourInput.value });
      if (version !== saveVersion) return;
      const summary = document.createElement("p");
      summary.textContent = `${width} × ${height} px · ${chosen === "transparent" ? "PNG" : "JPG"} · ${formatBytes(blob.size)}`;
      result.dataset.state = "done";
      result.replaceChildren(summary, downloads.add(blob, name));
      result.hidden = false;
      result.removeAttribute("aria-busy");
    } catch (error) {
      if (version === saveVersion) showError(error);
    }
  }, 400);
}

async function add(files: FileList | File[]) {
  const chosen = files[0];
  if (!chosen) return;
  selection?.abort();
  selection = new AbortController();
  worker?.terminate();
  worker = undefined;
  queue = Promise.resolve();
  file = chosen;
  photo = undefined;
  editor.hidden = true;
  findButton.disabled = true;
  clearResult();
  setHistory({ canUndo: false, canRedo: false });
  backdrop?.close();
  backdrop = undefined;
  pictureInput.value = "";
  status.textContent = `Opening ${chosen.name}…`;
  progress.hidden = false;
  try {
    const opened = await task<OpenResult>("open", chosen);
    photo = opened;
    canvas.width = opened.previewWidth;
    canvas.height = opened.previewHeight;
    original = layer(opened.previewWidth, opened.previewHeight);
    original.getContext("2d")!.putImageData(opened.original, 0, 0);
    cutout = layer(opened.previewWidth, opened.previewHeight);
    editor.hidden = false;
    status.textContent = files.length > 1 ? `Using the first file, ${chosen.name}.` : chosen.name;
    render();
    findButton.disabled = false;
    if (source() === "people" && peopleReady) await findPeople();
    else await findPlain();
  } catch (error) {
    status.textContent = "";
    showError(error);
  } finally {
    progress.hidden = true;
  }
}

function findPlain() {
  return update("find", { source: "plain", tolerance: toleranceInput.valueAsNumber, smooth: smoothInput.checked });
}

function showSource() {
  const people = source() === "people";
  peoplePanel.hidden = !people;
  toleranceInput.disabled = people;
}

/** Shows the download note only until the files are kept on this device. */
async function checkDownloaded() {
  try {
    const cache = await caches.open(peoplePanel.dataset.cache!);
    if (await cache.match(peoplePanel.dataset.key!)) downloadNote.hidden = true;
  } catch {
    // Without the Cache API the note stays, which is still true.
  }
}

async function findPeople() {
  if (!photo) return;
  clearResult();
  result.setAttribute("aria-busy", "true");
  progress.hidden = false;
  progress.removeAttribute("value");
  findButton.disabled = true;
  status.textContent = peopleReady ? "Finding the person…" : "Getting the person finder ready…";
  try {
    const view = await task<ViewResult>("find", { source: "people", tolerance: toleranceInput.valueAsNumber, smooth: smoothInput.checked },
      (value) => { progress.max = 100; progress.value = value; });
    peopleReady = true;
    downloadNote.hidden = true;
    if (view.engine) {
      engineNote.textContent = `${view.engine === "gpu" ? "Using your graphics chip" : "Using your processor"} · found in ${(view.seconds ?? 0).toFixed(1)} s`;
      engineNote.dataset.engine = view.engine;
      engineNote.hidden = false;
    }
    applyView(view);
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") return;
    // Fall back to the plain background so the photo still gets a result.
    document.querySelector<HTMLInputElement>("[name=bg-source][value=plain]")!.checked = true;
    showSource();
    const reason = error instanceof Error ? error.message : "The person finder could not start.";
    await findPlain();
    status.textContent = `${reason} Using Plain background instead.`;
  } finally {
    progress.hidden = true;
    progress.removeAttribute("value");
    findButton.disabled = !photo;
  }
}

for (const input of document.querySelectorAll<HTMLInputElement>("[name=bg-source]")) {
  input.addEventListener("change", () => {
    showSource();
    if (source() === "people") {
      void checkDownloaded();
      if (photo && peopleReady) void findPeople();
    } else if (photo) {
      void findPlain();
    }
  });
}
findButton.addEventListener("click", () => { void findPeople(); });
showSource();

toleranceInput.addEventListener("change", () => {
  if (photo && source() === "plain") findPlain();
});
smoothInput.addEventListener("change", () => {
  if (photo) update("refine", { smooth: smoothInput.checked });
});
for (const input of document.querySelectorAll<HTMLInputElement>("[name=bg-fill]")) {
  input.addEventListener("change", () => {
    pictureLabel.hidden = fill() !== "image";
    render();
    scheduleSave();
  });
}
colourInput.addEventListener("input", () => {
  const radio = document.querySelector<HTMLInputElement>("[name=bg-fill][value=colour]")!;
  radio.checked = true;
  pictureLabel.hidden = true;
  render();
});
colourInput.addEventListener("change", scheduleSave);
pictureInput.addEventListener("change", async () => {
  const picked = pictureInput.files?.[0];
  if (!picked || !photo) return;
  try {
    backdrop?.close();
    backdrop = await task<ImageBitmap>("backdrop", picked);
    render();
    scheduleSave();
  } catch (error) {
    showError(error);
  }
});
beforeInput.addEventListener("change", render);
undoButton.addEventListener("click", () => update("undo"));
redoButton.addEventListener("click", () => update("redo"));
growButton.addEventListener("click", () => update("grow", { pixels: 1 }));
shrinkButton.addEventListener("click", () => update("grow", { pixels: -1 }));

// Brush: points are sent in full-size pixels, a batch per frame.
let painting: { points: number[]; start: boolean; last?: [number, number]; frame?: number } | undefined;

function photoPoint(event: PointerEvent) {
  const box = canvas.getBoundingClientRect();
  const scale = photo!.width / box.width;
  return {
    x: (event.clientX - box.left) * scale,
    y: (event.clientY - box.top) * (photo!.height / box.height),
    radius: Math.max(1, (sizeInput.valueAsNumber / 2) * scale),
    preview: {
      x: (event.clientX - box.left) * (canvas.width / box.width),
      y: (event.clientY - box.top) * (canvas.height / box.height),
    },
  };
}

function flush() {
  if (!painting || !painting.points.length) return;
  const points = painting.last ? [...painting.last, ...painting.points] : painting.points;
  painting.last = [points[points.length - 2], points[points.length - 1]];
  const request = {
    points, radius: Math.max(1, (sizeInput.valueAsNumber / 2) * (photo!.width / canvas.getBoundingClientRect().width)),
    mode: brushSelect.value as BrushMode, start: painting.start,
  };
  painting.points = [];
  painting.start = false;
  task<Patch | null>("paint", request).then(applyPatch, showError);
}

canvas.addEventListener("pointerdown", (event) => {
  if (!photo || !brushSelect.value || event.button !== 0 || beforeInput.checked) return;
  event.preventDefault();
  canvas.setPointerCapture(event.pointerId);
  const point = photoPoint(event);
  painting = { points: [point.x, point.y], start: true };
  clearResult();
  result.setAttribute("aria-busy", "true");
  flush();
});
canvas.addEventListener("pointermove", (event) => {
  if (!photo) return;
  hover = photoPoint(event).preview;
  if (painting) {
    const point = photoPoint(event);
    painting.points.push(point.x, point.y);
    painting.frame ??= requestAnimationFrame(() => {
      if (painting) {
        painting.frame = undefined;
        flush();
      }
    });
  }
  render();
});
function endStroke() {
  if (!painting) return;
  if (painting.frame) cancelAnimationFrame(painting.frame);
  flush();
  painting = undefined;
  task<{ canUndo: boolean; canRedo: boolean }>("endStroke").then((state) => {
    setHistory(state);
    scheduleSave();
  }, showError);
}
canvas.addEventListener("pointerup", endStroke);
canvas.addEventListener("pointercancel", endStroke);
canvas.addEventListener("pointerleave", () => {
  hover = undefined;
  render();
});
sizeInput.addEventListener("input", render);
brushSelect.addEventListener("change", render);

listenForImages(add);
takeFile("/remove-background").then((incoming) => {
  if (incoming && !file) return add([incoming]);
}).catch(() => {
  if (!file) status.textContent = "Could not check for a file from the homepage. You can add it here.";
});
window.addEventListener("pagehide", (event) => {
  if (event.persisted) return;
  selection?.abort();
  clearResult();
  worker?.terminate();
  worker = undefined;
});
