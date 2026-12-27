import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { formatColor } from "../../lib/color";
import type { PaletteColor } from "../../lib/palette";
import { takeFile } from "../../lib/saved-data";
import { listenForImages } from "../shared/image-client";

type Spot = { x: number; y: number };
type Preview = { width: number; height: number; blob: Blob };
type Photo = Omit<Preview, "blob"> & {
  worker: Worker;
  signal: AbortSignal;
  spot: Spot;
  looking: boolean;
  paletteVersion: number;
};

const $ = <T extends Element = HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const settings = $("#photo-colors");
const status = $("#photo-color-status");
const copyStatus = $("#photo-color-copy-status");
const preview = $<HTMLButtonElement>("#photo-color-preview");
const image = $<HTMLImageElement>("#photo-color-image");
const marker = $("#photo-color-marker");
const across = $<HTMLInputElement>("#photo-color-x");
const down = $<HTMLInputElement>("#photo-color-y");
const closeUp = $<HTMLCanvasElement>("#photo-color-close-up");
const context = closeUp.getContext("2d");
const transparent = $("#photo-color-transparent");
const formats = (["hex", "rgb", "hsl"] as const).map((key) => ({
  key,
  input: $<HTMLInputElement>(`#photo-color-${key.toUpperCase()}`),
  copy: $<HTMLButtonElement>(`#photo-color-copy-${key.toUpperCase()}`),
}));
const palette = $("#photo-palette");
const paletteCount = $<HTMLSelectElement>("#photo-palette-count");
const paletteList = $("#photo-palette-list");
const paletteEmpty = $("#photo-palette-empty");
const copyAll = $<HTMLButtonElement>("#photo-palette-copy");

let worker: Worker | undefined;
let selection: AbortController | undefined;
let photo: Photo | undefined;
let previewUrl: string | undefined;
let pointer: number | undefined;
let paletteHexes: string[] = [];

function showStatus(node: HTMLElement, message: string, error = false) {
  node.textContent = message;
  node.toggleAttribute("data-error", error);
}

function showError(error: unknown, fallback: string) {
  showStatus(status, error instanceof Error ? error.message : fallback, true);
}

async function copyText(text: string, message: string, input?: HTMLInputElement) {
  const signal = photo?.signal;
  try {
    await navigator.clipboard.writeText(text);
    if (!signal?.aborted) showStatus(copyStatus, message);
  } catch {
    if (signal?.aborted) return;
    input?.select();
    showStatus(copyStatus, input ? "Couldn't copy automatically. Copy the selected value." :
      "Couldn't copy automatically. You can select and copy the colour codes.", true);
  }
}

for (const { key, input, copy } of formats) {
  copy.addEventListener("click", () => {
    void copyText(input.value, `${key.toUpperCase()} copied.`, input);
  });
}
copyAll.addEventListener("click", () => { void copyText(paletteHexes.join("\n"), "Main colours copied."); });

function showFormats(values?: ReturnType<typeof formatColor>) {
  for (const { key, input, copy } of formats) {
    input.value = values?.[key] ?? "";
    copy.disabled = !values;
  }
}

function showLook({ data, width, height }: ImageData) {
  const centerX = Math.floor(width / 2), centerY = Math.floor(height / 2);
  const center = (centerY * width + centerX) * 4;
  transparent.hidden = data[center + 3] !== 0;
  showFormats(transparent.hidden ? formatColor({ r: data[center], g: data[center + 1], b: data[center + 2] }) : undefined);
  if (!context) return;
  const size = closeUp.width / width;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const offset = (y * width + x) * 4;
      context.fillStyle = (x + y) % 2 ? "#ccc" : "#fff";
      context.fillRect(x * size, y * size, size, size);
      context.fillStyle = `rgba(${data[offset]}, ${data[offset + 1]}, ${data[offset + 2]}, ${data[offset + 3] / 255})`;
      context.fillRect(x * size, y * size, size, size);
    }
  }
  const left = centerX * size, top = centerY * size;
  context.strokeStyle = "#fff";
  context.lineWidth = 3;
  context.strokeRect(left + 1.5, top + 1.5, size - 3, size - 3);
  context.strokeStyle = "#000";
  context.lineWidth = 1;
  context.strokeRect(left + .5, top + .5, size - 1, size - 1);
}

async function readSpot(current: Photo) {
  if (current.looking) return;
  current.looking = true;
  const { spot, signal } = current;
  try {
    const pixels = await runTask<ImageData>(current.worker, "look", spot, { signal });
    if (!signal.aborted && spot === current.spot) showLook(pixels);
  } catch (error) {
    if (!signal.aborted && spot === current.spot) showError(error, "Could not read this spot.");
  } finally {
    current.looking = false;
    if (!signal.aborted && current.spot !== spot) void readSpot(current);
  }
}

function clearLook() {
  showFormats();
  transparent.hidden = true;
  context?.clearRect(0, 0, closeUp.width, closeUp.height);
}

function moveSpot(x: number, y: number, initial = false) {
  if (!photo) return;
  x = Math.min(photo.width - 1, Math.max(0, Math.round(x)));
  y = Math.min(photo.height - 1, Math.max(0, Math.round(y)));
  if (document.activeElement !== across) across.value = String(x);
  if (document.activeElement !== down) down.value = String(y);
  if (!initial && x === photo.spot.x && y === photo.spot.y) return;
  photo.spot = { x, y };
  marker.style.left = `${(x + .5) / photo.width * 100}%`;
  marker.style.top = `${(y + .5) / photo.height * 100}%`;
  clearLook();
  void readSpot(photo);
}

for (const [field, axis] of [[across, "x"], [down, "y"]] as const) {
  field.addEventListener("input", () => {
    if (!photo || !Number.isFinite(field.valueAsNumber)) return;
    const next = { ...photo.spot };
    next[axis] = field.valueAsNumber;
    moveSpot(next.x, next.y);
  });
  field.addEventListener("blur", () => {
    if (photo) field.value = String(photo.spot[axis]);
  });
}

function pointAt(event: PointerEvent) {
  if (!photo) return;
  const bounds = image.getBoundingClientRect();
  moveSpot(Math.floor((event.clientX - bounds.left) / bounds.width * photo.width),
    Math.floor((event.clientY - bounds.top) / bounds.height * photo.height));
}

preview.addEventListener("pointerdown", (event) => {
  if (!photo || event.button !== 0 || pointer !== undefined) return;
  pointer = event.pointerId;
  preview.setPointerCapture(pointer);
  pointAt(event);
});
preview.addEventListener("pointermove", (event) => {
  if (event.pointerId === pointer) pointAt(event);
});
preview.addEventListener("pointerup", (event) => {
  if (event.pointerId === pointer) pointAt(event);
});
preview.addEventListener("lostpointercapture", (event) => {
  if (event.pointerId === pointer) pointer = undefined;
});
preview.addEventListener("click", (event) => {
  if (event.detail === 0 && photo) moveSpot(photo.spot.x, photo.spot.y, true);
});
const directions = new Map([
  ["ArrowLeft", [-1, 0]], ["ArrowRight", [1, 0]], ["ArrowUp", [0, -1]], ["ArrowDown", [0, 1]],
]);
preview.addEventListener("keydown", (event) => {
  const direction = directions.get(event.key);
  if (!photo || !direction) return;
  event.preventDefault();
  const step = event.shiftKey ? 10 : 1;
  moveSpot(photo.spot.x + direction[0] * step, photo.spot.y + direction[1] * step);
});

function showPalette(colors: PaletteColor[]) {
  paletteHexes = [];
  const items = colors.map(({ rgb, share }) => {
    const { hex, rgb: background } = formatColor(rgb);
    paletteHexes.push(hex);
    const item = document.createElement("li");
    const swatch = document.createElement("span");
    swatch.className = "swatch";
    swatch.style.backgroundColor = background;
    swatch.setAttribute("aria-hidden", "true");
    const code = document.createElement("code");
    code.textContent = hex;
    const percent = document.createElement("span");
    percent.textContent = `${Math.round(share * 100)}%`;
    const copy = document.createElement("button");
    copy.type = "button";
    copy.textContent = "Copy";
    copy.setAttribute("aria-label", `Copy ${hex}`);
    copy.addEventListener("click", () => { void copyText(hex, `${hex} copied.`); });
    item.append(swatch, code, percent, copy);
    return item;
  });
  paletteList.replaceChildren(...items);
  paletteEmpty.hidden = items.length > 0;
  copyAll.disabled = !items.length;
}

async function readPalette(current: Photo) {
  const version = ++current.paletteVersion;
  const { signal } = current;
  const isCurrent = () => !signal.aborted && version === current.paletteVersion;
  paletteList.setAttribute("aria-busy", "true");
  try {
    const colors = await runTask<PaletteColor[]>(current.worker, "palette", Number(paletteCount.value), { signal });
    if (isCurrent()) showPalette(colors);
  } catch (error) {
    if (isCurrent()) showError(error, "Could not find the main colours.");
  } finally {
    if (isCurrent()) paletteList.removeAttribute("aria-busy");
  }
}
paletteCount.addEventListener("change", () => { if (photo) void readPalette(photo); });

function releasePreview() {
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = undefined;
  image.removeAttribute("src");
}

function stopWorker() {
  worker?.terminate();
  worker = undefined;
}

function resetView() {
  photo = undefined;
  settings.hidden = palette.hidden = true;
  if (pointer !== undefined && preview.hasPointerCapture(pointer)) preview.releasePointerCapture(pointer);
  pointer = undefined;
  releasePreview();
  clearLook();
  showPalette([]);
  paletteEmpty.hidden = true;
  paletteList.removeAttribute("aria-busy");
  showStatus(copyStatus, "");
}

async function add(files: FileList | File[]) {
  const file = files[0];
  if (!file) return;
  const note = files.length > 1 ? `Using the first file, ${file.name}.` : file.name;
  selection?.abort();
  // A worker with an open photo can close it before decoding the next one.
  // Stop a worker that is still opening so two full photos never decode together.
  if (!photo) stopWorker();
  resetView();
  showStatus(status, `Opening ${file.name}…`);
  selection = new AbortController();
  const { signal } = selection;
  try {
    const activeWorker = worker ??= new Worker(new URL("../../workers/photo-colors.ts", import.meta.url), { type: "module" });
    const { width, height, blob } = await runTask<Preview>(activeWorker, "open", file, { signal });
    if (signal.aborted) return;
    previewUrl = URL.createObjectURL(blob);
    image.src = previewUrl;
    await image.decode();
    if (signal.aborted) return;
    across.max = String(width - 1);
    down.max = String(height - 1);
    const spot = { x: Math.floor(width / 2), y: Math.floor(height / 2) };
    photo = { width, height, worker: activeWorker, signal, spot, looking: false, paletteVersion: 0 };
    settings.hidden = palette.hidden = false;
    showStatus(status, note);
    moveSpot(spot.x, spot.y, true);
    void readPalette(photo);
  } catch (error) {
    if (signal.aborted) return;
    stopWorker();
    resetView();
    showError(error, "This photo could not be opened. Try another photo.");
  }
}

listenForImages(add);
takeFile("/image-color-picker").then((incoming) => {
  if (incoming && !selection) return add([incoming]);
}).catch(() => {
  if (!selection) showStatus(status, "Could not check for a photo from the homepage. You can add it here.", true);
});
window.addEventListener("pagehide", (event) => {
  if (event.persisted) return;
  selection?.abort();
  stopWorker();
  releasePreview();
});
