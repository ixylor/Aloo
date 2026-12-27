import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { isNeutral, neutral, type Adjustments } from "../../lib/adjust";
import { takeFile } from "../../lib/saved-data";
import type { AdjustedPhoto } from "../../workers/adjust-image";
import { maxFiles } from "../compress-image/types";
import { imageResult, pendingImage, resetImageResult, runImageBatch } from "../shared/image-batch";
import { imageWorker, listenForImages } from "../shared/image-client";
import { editedImageName, imageDownloads } from "../shared/image-downloads";

const controls = document.querySelector<HTMLFieldSetElement>("#adjust-settings")!;
const sliders = [...controls.querySelectorAll<HTMLInputElement>('input[type="range"]')].map((input) => ({
  input,
  key: input.id as Exclude<keyof Adjustments, "blackAndWhite">,
  value: controls.querySelector<HTMLElement>(`[data-value="${input.id}"]`)!,
}));
const blackAndWhite = document.querySelector<HTMLInputElement>("#black-and-white")!;
const preview = document.querySelector<HTMLElement>("#adjust-preview")!;
const image = preview.querySelector("img")!;
const showOriginal = document.querySelector<HTMLInputElement>("#show-original")!;
const results = document.querySelector<HTMLElement>("#image-results")!;
const status = document.querySelector<HTMLElement>("#image-status")!;
const worker = imageWorker();
const previewWorker = imageWorker();
const downloads = imageDownloads(worker, status, () => saving?.signal);

type Preview = {
  controller: AbortController;
  opening?: Promise<void>;
  updating?: Promise<void>;
  originalUrl?: string;
  adjustedUrl?: string;
  rendered?: Adjustments;
  note: string;
};

let photos: (ReturnType<typeof imageResult> & { file: File })[] = [];
let source: Preview | undefined;
let settings = neutral;
let saving: AbortController | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
let selectionNote = "";

function stopSaving() {
  clearTimeout(timer);
  saving?.abort();
  if (saving) worker.stop();
  saving = undefined;
  downloads.reset();
}

function showPreview(session: Preview) {
  const url = showOriginal.checked || isNeutral(settings)
    ? session.originalUrl : session.adjustedUrl ?? session.originalUrl;
  if (url && image.getAttribute("src") !== url) image.src = url;
  preview.hidden = !url;
}

function showStatus(session: Preview) {
  status.textContent = [session.note, selectionNote].filter(Boolean).join(" ");
}

async function openPreview(session: Preview, file: File) {
  const { signal } = session.controller;
  try {
    const blob = await runTask<Blob>(previewWorker.start(), "openAdjustPreview", file, { signal });
    if (signal.aborted) return;
    session.originalUrl = URL.createObjectURL(blob);
    session.note = "";
    showPreview(session);
  } catch (error) {
    if (signal.aborted) return;
    const message = error instanceof Error ? error.message : "This image could not be opened.";
    session.note = `${file.name} — ${message}`;
  }
  showStatus(session);
}

function updatePreview(session: Preview) {
  const { signal } = session.controller;
  return session.updating ??= (async () => {
    await session.opening;
    if (!session.originalUrl) return;
    while (!signal.aborted && session.rendered !== settings && !isNeutral(settings)) {
      const choice = settings;
      try {
        const blob = await runTask<Blob>(previewWorker.start(), "previewAdjustment", choice, { signal });
        if (signal.aborted || choice !== settings) continue;
        const oldUrl = session.adjustedUrl;
        session.adjustedUrl = URL.createObjectURL(blob);
        session.note = "";
        showPreview(session);
        if (oldUrl) URL.revokeObjectURL(oldUrl);
      } catch {
        if (signal.aborted || choice !== settings) continue;
        session.note = "Could not update the preview. You can still save the photos.";
      }
      session.rendered = choice;
      showStatus(session);
    }
  })().finally(() => { session.updating = undefined; });
}

function refresh() {
  stopSaving();
  const session = source;
  if (!session) return;
  for (const photo of photos) resetImageResult(photo, photo.file);
  showPreview(session);
  showStatus(session);
  void updatePreview(session);
  if (isNeutral(settings)) return;

  saving = new AbortController();
  const { signal } = saving;
  const choice = settings;
  timer = setTimeout(async () => {
    await updatePreview(session);
    if (signal.aborted) return;
    const jobs = photos.map((photo) => ({ ...pendingImage(photo, photo.file), file: photo.file }));
    await runImageBatch(jobs, signal, downloads, async ({ file }) => {
      const { blob, extension } = await runTask<AdjustedPhoto>(
        worker.start(), "saveAdjustment", { file, settings: choice }, { signal });
      return { blob, name: editedImageName(file, "adjusted", extension) };
    }, "Could not save this image.");
  }, 250);
}

function clearPhotos() {
  stopSaving();
  source?.controller.abort();
  previewWorker.stop();
  if (source?.originalUrl) URL.revokeObjectURL(source.originalUrl);
  if (source?.adjustedUrl) URL.revokeObjectURL(source.adjustedUrl);
  source = undefined;
  preview.hidden = true;
  image.removeAttribute("src");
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
  source = { controller: new AbortController(), note: "Opening preview…" };
  source.opening = openPreview(source, photos[0].file);
  showStatus(source);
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
  if (source?.originalUrl) source.note = "";
  refresh();
});
showOriginal.addEventListener("change", () => { if (source) showPreview(source); });
listenForImages(add);
takeFile("/adjust-image").then((file) => {
  if (file && !photos.length) add([file]);
}).catch(() => {
  if (!photos.length) status.textContent = "Could not check for a file from the homepage. You can add it here.";
});
window.addEventListener("pagehide", (event) => {
  if (!event.persisted) clearPhotos();
});
