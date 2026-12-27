import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { boxFrom, keepInside, maxBoxes, pixelBox, type CoverStyle } from "../../lib/hide-details";
import { takeFile } from "../../lib/saved-data";
import type { HiddenImage } from "../../workers/hide-details";
import { drawCropFrame, type CropRect } from "../shared/crop-frame";
import { listenForImages } from "../shared/image-client";
import { editedImageName, imageDownloadLinks } from "../shared/image-downloads";

type Picture = { width: number; height: number; blob: Blob; extension: string };
type Entry = { box: CropRect; fill: HTMLElement; button: HTMLButtonElement; item: HTMLLIElement };
type Drag = {
  id: number; x: number; y: number; scaleX: number; scaleY: number;
  start: CropRect; entry?: Entry; resize: boolean; changed: boolean;
};

const settings = document.querySelector<HTMLFieldSetElement>("#cover-settings")!;
const picker = document.querySelector<HTMLInputElement>("#images")!;
const status = document.querySelector<HTMLElement>("#picture-status")!;
const stage = document.querySelector<HTMLElement>("#picture-stage")!;
const original = document.querySelector<HTMLImageElement>("#original-picture")!;
const covered = document.querySelector<HTMLImageElement>("#covered-picture")!;
const add = document.querySelector<HTMLButtonElement>("#add-cover")!;
const limit = document.querySelector<HTMLElement>("#box-limit")!;
const list = document.querySelector<HTMLUListElement>("#cover-list")!;
const select = document.querySelector<HTMLSelectElement>("#cover-style")!;
const warning = document.querySelector<HTMLElement>("#squares-warning")!;
const result = document.querySelector<HTMLElement>("#cover-result")!;
const note = document.querySelector<HTMLElement>("#cover-note")!;
const downloads = imageDownloadLinks();
const entries: Entry[] = [];
const draft = document.createElement("span");
draft.className = "box-fill";
draft.hidden = true;
stage.append(draft);

let file: File | undefined;
let picture: Picture | undefined;
let worker: Worker | undefined;
let readyWorker: Worker | undefined;
let selection: AbortController | undefined;
let originalUrl: string | undefined;
let drag: Drag | undefined;
let timer: ReturnType<typeof setTimeout>;
let revision = 0;
let pending = Promise.resolve();

function startWorker() {
  const port = new Worker(new URL("../../workers/hide-details.ts", import.meta.url), { type: "module" });
  function failed() {
    port.terminate();
    if (worker === port) worker = undefined;
  }
  port.addEventListener("error", failed, { once: true });
  port.addEventListener("messageerror", failed, { once: true });
  worker = port;
  return port;
}

function clearResult() {
  revision++;
  clearTimeout(timer);
  result.hidden = true;
  result.replaceChildren();
  covered.hidden = true;
  covered.removeAttribute("src");
  delete stage.dataset.preview;
  downloads.reset();
}

function showError(error: unknown) {
  result.dataset.state = "error";
  result.textContent = error instanceof Error ? error.message : "Could not prepare the picture. Try another picture.";
  result.hidden = false;
}

function scheduleSave() {
  clearResult();
  if (!entries.length || !picture || !file || !selection) return;
  const version = revision;
  const image = picture;
  const input = file;
  const { signal } = selection;
  const request = { boxes: entries.map(({ box }) => box), style: select.value as CoverStyle };
  const current = () => version === revision && !signal.aborted;
  const progress = document.createElement("progress");
  progress.setAttribute("aria-label", "Preparing picture");
  delete result.dataset.state;
  result.replaceChildren(progress);
  result.hidden = false;
  timer = setTimeout(() => {
    // Finish an in-progress save before starting another full-size canvas.
    pending = pending.then(async () => {
      if (!current()) return;
      try {
        const port = worker ?? startWorker();
        if (port !== readyWorker) {
          await runTask(port, "openPicture", input, { signal });
          if (port === worker) readyWorker = port;
        }
        if (!current()) return;
        const output = await runTask<HiddenImage>(port, "savePicture", request, { signal });
        if (!current()) return;
        if (output.preview) {
          covered.src = downloads.url(output.preview);
          await covered.decode();
          if (!current()) return;
          covered.hidden = false;
          stage.dataset.preview = "";
        }
        const name = editedImageName(input, "hidden", image.extension);
        const link = downloads.add(output.blob, name);
        link.textContent = `Download ${image.extension.toUpperCase()}`;
        result.dataset.state = "done";
        result.replaceChildren(link);
      } catch (error) {
        if (current()) showError(error);
      }
    });
  }, 200);
}

function draw(entry: Entry, box: CropRect) {
  if (!picture) return;
  entry.box = box;
  const area = pixelBox(box, picture.width, picture.height);
  drawCropFrame(entry.fill, area, picture);
  const { style } = entry.button;
  style.setProperty("--x", `${area.x / picture.width * 100}%`);
  style.setProperty("--y", `${area.y / picture.height * 100}%`);
  style.setProperty("--w", `${area.width / picture.width * 100}%`);
  style.setProperty("--h", `${area.height / picture.height * 100}%`);
}

function labelBoxes() {
  for (const [index, entry] of entries.entries()) {
    entry.button.setAttribute("aria-label", `Box ${index + 1}`);
    entry.item.firstElementChild!.textContent = `Remove box ${index + 1}`;
  }
  list.hidden = entries.length === 0;
  add.disabled = entries.length >= maxBoxes;
  limit.hidden = !add.disabled;
}

function remove(entry: Entry, fromList: boolean) {
  if (drag) return;
  const index = entries.indexOf(entry);
  entries.splice(index, 1);
  entry.fill.remove();
  entry.button.remove();
  entry.item.remove();
  labelBoxes();
  const next = entries[index] ?? entries[index - 1];
  const focus = fromList ? next?.item.querySelector("button") : next?.button;
  (focus ?? add).focus({ preventScroll: true });
  scheduleSave();
}

const arrows: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
};

function resized(box: CropRect, dx: number, dy: number): CropRect {
  return {
    ...box,
    width: Math.min(picture!.width - box.x, Math.max(1, box.width + dx)),
    height: Math.min(picture!.height - box.y, Math.max(1, box.height + dy)),
  };
}

function moved(box: CropRect, dx: number, dy: number): CropRect {
  return keepInside({ ...box, x: box.x + dx, y: box.y + dy }, picture!.width, picture!.height);
}

function addBox(box: CropRect) {
  if (entries.length >= maxBoxes) return;
  const fill = document.createElement("span");
  fill.className = "box-fill";
  const button = document.createElement("button");
  button.type = "button";
  button.className = "box-control";
  button.setAttribute("aria-describedby", "box-help");
  const handle = document.createElement("span");
  handle.className = "box-handle";
  handle.setAttribute("aria-hidden", "true");
  button.append(handle);
  const item = document.createElement("li");
  const removeButton = document.createElement("button");
  removeButton.type = "button";
  item.append(removeButton);
  const entry = { box, fill, button, item };
  stage.append(fill, button);
  list.append(item);
  entries.push(entry);
  draw(entry, box);
  labelBoxes();
  button.focus({ preventScroll: true });
  removeButton.addEventListener("click", () => remove(entry, true));
  button.addEventListener("keydown", (event) => {
    if (drag || !picture) return;
    if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      remove(entry, false);
    } else if (Object.hasOwn(arrows, event.key)) {
      event.preventDefault();
      const [x, y] = arrows[event.key];
      const dx = x * picture.width / 100;
      const dy = y * picture.height / 100;
      draw(entry, event.shiftKey ? resized(entry.box, dx, dy) : moved(entry.box, dx, dy));
      scheduleSave();
    }
  });
  scheduleSave();
}

add.addEventListener("click", () => {
  if (!picture || drag) return;
  const { width, height } = picture;
  const w = Math.max(1, width / 4);
  const h = Math.max(1, height / 5);
  addBox({ x: (width - w) / 2, y: (height - h) / 2, width: w, height: h });
});

select.addEventListener("change", () => {
  stage.dataset.style = select.value;
  warning.hidden = select.value !== "squares";
  if (!drag) scheduleSave();
  else clearResult();
});

stage.addEventListener("pointerdown", (event) => {
  if (!picture || drag || event.button !== 0) return;
  const target = event.target as HTMLElement;
  const entry = entries.find(({ button }) => button.contains(target));
  const rect = original.getBoundingClientRect();
  if (!rect.width || !rect.height || (!entry && entries.length >= maxBoxes)) return;
  const scaleX = picture.width / rect.width;
  const scaleY = picture.height / rect.height;
  const x = event.clientX;
  const y = event.clientY;
  const start = entry?.box ?? { x: (x - rect.left) * scaleX, y: (y - rect.top) * scaleY, width: 0, height: 0 };
  event.preventDefault();
  stage.setPointerCapture(event.pointerId);
  entry?.button.focus({ preventScroll: true });
  drag = { id: event.pointerId, x, y, scaleX, scaleY, start, entry, resize: target.classList.contains("box-handle"), changed: false };
  clearResult();
});

function updateDrag(event: PointerEvent) {
  if (!picture || drag?.id !== event.pointerId) return;
  const { start, entry, scaleX, scaleY, resize } = drag;
  const dx = event.clientX - drag.x;
  const dy = event.clientY - drag.y;
  if (!drag.changed && Math.hypot(dx, dy) < (entry ? 1 : 4)) return;
  drag.changed = true;
  if (entry) {
    draw(entry, resize ? resized(start, dx * scaleX, dy * scaleY) : moved(start, dx * scaleX, dy * scaleY));
  } else {
    const box = boxFrom(start, { x: start.x + dx * scaleX, y: start.y + dy * scaleY }, picture.width, picture.height);
    draft.hidden = Math.hypot(dx, dy) < 4 || !box.width || !box.height;
    if (!draft.hidden) drawCropFrame(draft, pixelBox(box, picture.width, picture.height), picture);
    return box;
  }
}

stage.addEventListener("pointermove", updateDrag);
stage.addEventListener("pointerup", (event) => {
  if (drag?.id !== event.pointerId) return;
  const box = updateDrag(event);
  const commit = box && !draft.hidden;
  drag = undefined;
  draft.hidden = true;
  if (commit) addBox(box);
  else scheduleSave();
});
stage.addEventListener("lostpointercapture", (event) => {
  if (drag?.id !== event.pointerId) return;
  if (drag.entry) draw(drag.entry, drag.start);
  drag = undefined;
  draft.hidden = true;
  scheduleSave();
});

function resetPicture() {
  selection?.abort();
  worker?.terminate();
  worker = readyWorker = undefined;
  pending = Promise.resolve();
  clearResult();
  picture = undefined;
  drag = undefined;
  draft.hidden = true;
  settings.hidden = true;
  note.hidden = true;
  for (const { fill, button } of entries) {
    fill.remove();
    button.remove();
  }
  entries.length = 0;
  list.replaceChildren();
  labelBoxes();
  if (originalUrl) URL.revokeObjectURL(originalUrl);
  originalUrl = undefined;
  original.removeAttribute("src");
}

async function open(files: FileList | File[]) {
  const input = files[0];
  if (!input) return;
  resetPicture();
  select.value = stage.dataset.style = "black";
  warning.hidden = true;
  file = input;
  selection = new AbortController();
  const { signal } = selection;
  status.textContent = "Opening picture…";
  try {
    const port = startWorker();
    const image = await runTask<Picture>(port, "openPicture", input, { signal });
    if (signal.aborted) return;
    readyWorker = port;
    originalUrl = URL.createObjectURL(image.blob);
    original.src = originalUrl;
    await original.decode();
    if (signal.aborted) return;
    picture = image;
    settings.hidden = false;
    note.hidden = false;
    status.textContent = files.length > 1 ? `Using the first picture, ${input.name}.` : input.name;
  } catch (error) {
    if (signal.aborted) return;
    resetPicture();
    status.textContent = "";
    showError(error);
  }
}

listenForImages(open);
takeFile("/hide-details").then((incoming) => {
  if (incoming && !file) return open([incoming]);
}).catch(() => {
  if (!file) status.textContent = "Could not open a picture from the homepage. You can choose it here.";
});
window.addEventListener("pagehide", (event) => {
  if (event.persisted) return;
  resetPicture();
  file = undefined;
  picker.value = "";
});
