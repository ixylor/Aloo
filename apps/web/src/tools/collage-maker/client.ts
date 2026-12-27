import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { collageLayouts, placeCollage, type CollageCell } from "../../lib/collage";
import { formatBytes } from "../../lib/format";
import type { Position } from "../shared/crop-frame";
import { faceCropDialog } from "../shared/face-crop-dialog";
import { imageDownloadLinks } from "../shared/image-downloads";
import { latestPhotoResult } from "../shared/latest-photo-result";
import { photoWorker } from "../shared/photo-worker";
import { sheetPhotos, type PhotoListItem } from "../shared/sheet-photos";
import { collageSize, maxCollagePhotos, type CollageRequest } from "./types";

const settings = document.querySelector("#collage-settings")!;
const layout = document.querySelector<HTMLSelectElement>("#collage-layout")!;
const shape = document.querySelector<HTMLSelectElement>("#collage-shape")!;
const gap = document.querySelector<HTMLInputElement>("#collage-gap")!;
const gapNumber = document.querySelector<HTMLOutputElement>("#collage-gap-number")!;
const colour = document.querySelector<HTMLInputElement>("#collage-colour")!;
const format = document.querySelector<HTMLSelectElement>("#collage-format")!;
const result = document.querySelector<HTMLElement>("#collage-result")!;
const status = document.querySelector("#collage-status")!;
const progress = result.querySelector("progress")!;
const preview = document.querySelector<HTMLImageElement>("#collage-preview")!;
const download = document.querySelector("#collage-download")!;
const dialog = document.querySelector<HTMLDialogElement>("#collage-crop")!;
const worker = photoWorker(() => new Worker(new URL("../../workers/collage-maker.ts", import.meta.url), { type: "module" }));
const latest = latestPhotoResult();
const links = imageDownloadLinks();
let layoutCount = 0;
let preferredLayout = "grid";
let cropSize = { width: 1, height: 1 };
const showCrop = faceCropDialog(dialog, () => cropSize, refresh);

interface CollagePhoto extends PhotoListItem {
  position: Position;
  zoom: number;
  up: HTMLButtonElement;
  down: HTMLButtonElement;
  adjust: HTMLButtonElement;
}

const intake = sheetPhotos({
  prefix: "collage", route: "/collage-maker", limit: maxCollagePhotos, copies: false,
  limitMessage: "Choose up to 9 photos.",
  startWorker: worker.start, makePhoto, changed: refresh, listChanged: updateButtons,
});
const photos = intake.photos;

function updateButtons() {
  photos.forEach(({ up, down, adjust }, index) => {
    up.disabled = index === 0;
    down.disabled = index === photos.length - 1;
    adjust.disabled = intake.loading || photos.length < 2;
  });
}

function makePhoto(item: PhotoListItem, row: HTMLLIElement): CollagePhoto {
  const up = row.querySelector<HTMLButtonElement>("[data-up]")!;
  const down = row.querySelector<HTMLButtonElement>("[data-down]")!;
  const adjust = row.querySelector<HTMLButtonElement>("[data-adjust]")!;
  const photo = { ...item, up, down, adjust, position: { x: 0.5, y: 0.5 }, zoom: 1 };
  up.setAttribute("aria-label", `Move ${item.file.name} up`);
  down.setAttribute("aria-label", `Move ${item.file.name} down`);
  adjust.setAttribute("aria-label", `Adjust ${item.file.name}`);
  up.addEventListener("click", () => move(photo, -1, up));
  down.addEventListener("click", () => move(photo, 1, down));
  adjust.addEventListener("click", () => {
    cropSize = boxes(collageSize(shape.value))[photos.indexOf(photo)];
    showCrop(photo, `Adjust ${item.file.name}`);
  });
  return photo;
}

function move(photo: CollagePhoto, direction: -1 | 1, button: HTMLButtonElement) {
  const focused = document.activeElement === button;
  intake.move(photo, direction);
  if (focused) (button.disabled ? photo.adjust : button).focus();
}

function updateLayouts() {
  if (layoutCount === intake.expectedCount) return;
  layoutCount = intake.expectedCount;
  const layouts = collageLayouts(layoutCount);
  layout.replaceChildren(...layouts.map(({ id, name }) => new Option(name, id)));
  if (layouts.some(({ id }) => id === preferredLayout)) layout.value = preferredLayout;
  layout.disabled = !layouts.length;
}

function boxes({ width, height }: { width: number; height: number }): CollageCell[] {
  const layouts = collageLayouts(photos.length);
  const selected = layouts.find(({ id }) => id === layout.value) ?? layouts[0];
  return placeCollage(selected.cells, width, height, gap.valueAsNumber);
}

function clearResult() {
  latest.cancel();
  download.replaceChildren();
  preview.removeAttribute("src");
  preview.hidden = progress.hidden = true;
  status.textContent = "";
  delete result.dataset.state;
  links.reset();
}

function refresh() {
  clearResult();
  document.querySelector<HTMLElement>("#collage-layout-preview")!.hidden = true;
  updateLayouts();
  updateButtons();
  if (intake.loading) return;
  if (photos.length < 2) {
    status.textContent = "Add at least 2 photos.";
    return;
  }
  const size = collageSize(shape.value);
  try {
    const cells = boxes(size);
    const request: CollageRequest = {
      ...size, colour: colour.value, format: format.value === "png" ? "png" : "jpg",
      photos: photos.map(({ file, position, zoom }, index) => ({ file, position, zoom, box: cells[index] })),
    };
    showLayout(request);
    latest.schedule((signal) => {
      signal.addEventListener("abort", () => { progress.hidden = true; }, { once: true });
      return prepare(request, signal);
    });
  } catch (error) {
    showError(error);
  }
}

function showLayout(request: CollageRequest) {
  const layout = document.querySelector<HTMLElement>("#collage-layout-preview")!;
  layout.style.aspectRatio = `${request.width} / ${request.height}`;
  layout.style.backgroundColor = request.colour;
  layout.replaceChildren(...request.photos.map(({ box, position, zoom }, index) => {
    const frame = document.createElement("div");
    const picture = document.createElement("img");
    frame.style.cssText = `left:${box.x / request.width * 100}%;top:${box.y / request.height * 100}%;width:${box.width / request.width * 100}%;height:${box.height / request.height * 100}%`;
    picture.src = photos[index].url;
    picture.alt = "";
    picture.style.objectPosition = `${position.x * 100}% ${position.y * 100}%`;
    picture.style.transform = `scale(${zoom})`;
    frame.append(picture);
    return frame;
  }));
  layout.hidden = false;
}

function showError(error: unknown) {
  status.textContent = (error as Error).message;
  result.dataset.state = "error";
}

async function prepare(request: CollageRequest, signal: AbortSignal) {
  progress.value = 0;
  progress.hidden = false;
  try {
    const output = await runTask<{ blob: Blob; preview: Blob }>(worker.start(), "render", request, {
      signal, onProgress: (value) => { progress.value = value; },
    });
    if (signal.aborted) return;
    preview.src = links.url(output.preview);
    preview.hidden = false;
    status.textContent = `${request.width} × ${request.height} px · ${formatBytes(output.blob.size)}`;
    download.append(links.add(output.blob, `collage.${request.format}`));
    result.dataset.state = "done";
  } catch (error) {
    if (!signal.aborted) showError(error);
  } finally {
    if (!signal.aborted) progress.hidden = true;
  }
}

settings.addEventListener("input", (event) => {
  if (event.target === layout) preferredLayout = layout.value;
  gapNumber.value = `${gap.value} px`;
  refresh();
});
window.addEventListener("pagehide", (event) => {
  if (event.persisted) return;
  intake.stop();
  clearResult();
  worker.stop();
});
