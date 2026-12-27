import { takeFile } from "../../lib/saved-data";
import type { MarkSpot } from "../../lib/watermark";
import type { WatermarkSettings } from "../../workers/watermark-image";
import { maxFiles } from "../compress-image/types";
import { imageResult } from "../shared/image-batch";
import { listenForImages } from "../shared/image-client";
import { imageEditBatch, type EditPhoto } from "../shared/image-edit-batch";
import { liveImagePreview } from "../shared/image-preview";

const controls = document.querySelector<HTMLFieldSetElement>("#watermark-settings")!;
const kind = controls.querySelector<HTMLSelectElement>("#mark-kind")!;
const text = controls.querySelector<HTMLInputElement>("#mark-text")!;
const colour = controls.querySelector<HTMLSelectElement>("#mark-colour")!;
const ownColour = controls.querySelector<HTMLInputElement>("#mark-own-colour")!;
const picture = controls.querySelector<HTMLInputElement>("#mark-picture")!;
const spot = controls.querySelector<HTMLSelectElement>("#mark-spot")!;
const size = controls.querySelector<HTMLInputElement>("#mark-size")!;
const strength = controls.querySelector<HTMLInputElement>("#mark-strength")!;
const angle = controls.querySelector<HTMLInputElement>("#mark-angle")!;
const repeat = controls.querySelector<HTMLInputElement>("#mark-repeat")!;
const textFields = controls.querySelector<HTMLElement>("#mark-text-fields")!;
const pictureField = controls.querySelector<HTMLElement>("#mark-picture-field")!;
const ownColourField = controls.querySelector<HTMLElement>("#mark-own-colour-field")!;
const values = [size, strength, angle].map((input) => ({
  input, output: controls.querySelector<HTMLElement>(`[data-value="${input.id}"]`)!,
}));
const results = document.querySelector<HTMLElement>("#image-results")!;
const status = document.querySelector<HTMLElement>("#image-status")!;

let photos: EditPhoto[] = [];
let settings: WatermarkSettings | undefined;
let selectionNote = "";
let missing = "";
const preview = liveImagePreview({
  preview: document.querySelector<HTMLElement>("#watermark-preview")!,
  openTask: "openWatermarkPreview",
  editTask: "previewWatermark",
  settings: () => settings,
  status: showStatus,
});
const batch = imageEditBatch(status, "saveWatermark", "watermarked", preview.update);

function showStatus() {
  status.textContent = [missing, preview.note, selectionNote].filter(Boolean).join(" ");
}

function refresh() {
  const usePicture = kind.value === "picture";
  textFields.hidden = usePicture;
  pictureField.hidden = !usePicture;
  // Repeated marks cover the whole photo, so there is no place to choose.
  document.querySelector<HTMLElement>("#mark-spot-field")!.hidden = repeat.checked;
  ownColourField.hidden = colour.value !== "own";
  for (const { input, output } of values) output.textContent = input.value + input.dataset.unit!;
  const placement = {
    spot: spot.value as MarkSpot, size: size.valueAsNumber, strength: strength.valueAsNumber,
    angle: angle.valueAsNumber, repeat: repeat.checked,
  };
  const logo = picture.files?.[0];
  const words = text.value.trim();
  settings = usePicture
    ? logo && { ...placement, kind: "picture", picture: logo }
    : words ? { ...placement, kind: "text", text: words, colour: colour.value === "own" ? ownColour.value : colour.value } : undefined;
  missing = settings ? "" : usePicture ? "Choose the picture for your watermark." : "Type the text for your watermark.";
  if (!settings) preview.clearNote();
  batch.refresh(photos, settings);
  preview.show();
  showStatus();
  void preview.update();
}

function clearPhotos() {
  batch.stop();
  preview.clear();
  photos = [];
  results.replaceChildren();
}

function add(selection: FileList | File[]) {
  clearPhotos();
  selectionNote = selection.length > maxFiles ? `Only the first ${maxFiles} photos will be processed.` : "";
  photos = Array.from(selection).slice(0, maxFiles).map((file) => ({
    ...imageResult(results, file.name), file,
  }));
  results.hidden = !photos.length;
  controls.disabled = !photos.length;
  if (!photos.length) return;
  preview.open(photos[0].file);
  refresh();
}

controls.addEventListener("input", refresh);
listenForImages(add);
takeFile("/watermark-image").then((file) => {
  if (file && !photos.length) add([file]);
}).catch(() => {
  if (!photos.length) status.textContent = "Could not check for a file from the homepage. You can add it here.";
});
window.addEventListener("pagehide", (event) => {
  if (!event.persisted) clearPhotos();
});
