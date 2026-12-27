import { isNeutral, neutral, type Adjustments } from "../../lib/adjust";
import { takeFile } from "../../lib/saved-data";
import { maxFiles } from "../compress-image/types";
import { imageResult } from "../shared/image-batch";
import { listenForImages } from "../shared/image-client";
import { imageEditBatch, type EditPhoto } from "../shared/image-edit-batch";
import { liveImagePreview } from "../shared/image-preview";

const controls = document.querySelector<HTMLFieldSetElement>("#adjust-settings")!;
const sliders = [...controls.querySelectorAll<HTMLInputElement>('input[type="range"]')].map((input) => ({
  input,
  key: input.id as Exclude<keyof Adjustments, "blackAndWhite">,
  value: controls.querySelector<HTMLElement>(`[data-value="${input.id}"]`)!,
}));
const blackAndWhite = document.querySelector<HTMLInputElement>("#black-and-white")!;
const showOriginal = document.querySelector<HTMLInputElement>("#show-original")!;
const results = document.querySelector<HTMLElement>("#image-results")!;
const status = document.querySelector<HTMLElement>("#image-status")!;
const preview = liveImagePreview({
  preview: document.querySelector<HTMLElement>("#adjust-preview")!,
  openTask: "openAdjustPreview",
  editTask: "previewAdjustment",
  settings: () => isNeutral(settings) ? undefined : settings,
  showOriginal: () => showOriginal.checked,
  status: showStatus,
});
const batch = imageEditBatch(status, "saveAdjustment", "adjusted", preview.update);

let photos: EditPhoto[] = [];
let settings = neutral;
let selectionNote = "";

function showStatus() {
  status.textContent = [preview.note, selectionNote].filter(Boolean).join(" ");
}

function refresh() {
  batch.refresh(photos, isNeutral(settings) ? undefined : settings);
  if (!photos.length) return;
  preview.show();
  showStatus();
  void preview.update();
}

function clearPhotos() {
  batch.stop();
  preview.clear();
  showOriginal.checked = false;
  photos = [];
  results.replaceChildren();
}

function resetControls() {
  settings = neutral;
  for (const { input, value } of sliders) input.value = value.textContent = "0";
  blackAndWhite.checked = false;
}

function add(selection: FileList | File[]) {
  clearPhotos();
  resetControls();
  selectionNote = selection.length > maxFiles ? `Only the first ${maxFiles} photos will be processed.` : "";
  photos = Array.from(selection).slice(0, maxFiles).map((file) => ({
    ...imageResult(results, file.name), file,
  }));
  results.hidden = !photos.length;
  controls.disabled = !photos.length;
  if (!photos.length) return;
  preview.open(photos[0].file);
}

controls.addEventListener("input", () => {
  const choice = { ...neutral, blackAndWhite: blackAndWhite.checked };
  for (const { input, key, value } of sliders) {
    choice[key] = input.valueAsNumber;
    value.textContent = input.value;
  }
  settings = choice;
  refresh();
});
document.querySelector("#reset-adjustments")!.addEventListener("click", () => {
  resetControls();
  showOriginal.checked = false;
  preview.clearNote();
  refresh();
});
showOriginal.addEventListener("change", preview.show);
listenForImages(add);
takeFile("/adjust-image").then((file) => {
  if (file && !photos.length) add([file]);
}).catch(() => {
  if (!photos.length) status.textContent = "Could not check for a file from the homepage. You can add it here.";
});
window.addEventListener("pagehide", (event) => {
  if (!event.persisted) clearPhotos();
});
