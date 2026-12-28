import { setAction } from "../shared/file-steps";
import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { takeFile } from "../../lib/saved-data";
import { addTurn, noTurn, shouldTurn, type TurnFilter, type TurnStep } from "../../lib/turn";
import type { TurnPreview } from "../../workers/rotate-flip-image";
import { maxFiles } from "../compress-image/types";
import { imageResult, pendingImage, resetImageResult, runImageBatch } from "../shared/image-batch";
import { imageWorker, listenForImages } from "../shared/image-client";
import { editedImageName, imageDownloads } from "../shared/image-downloads";

const settings = document.querySelector<HTMLElement>("#turn-settings")!;
const filter = document.querySelector<HTMLSelectElement>("#turn-filter")!;
const results = document.querySelector<HTMLElement>("#image-results")!;
const status = document.querySelector<HTMLElement>("#image-status")!;
const worker = imageWorker();
const downloads = imageDownloads(worker, status, () => active?.signal);

type Photo = ReturnType<typeof imageResult> & {
  file: File;
  preview: HTMLElement;
  source?: Omit<TurnPreview, "blob">;
  previewUrl?: string;
  error?: string;
};

let photos: Photo[] = [];
let turn = noTurn;
let opening: AbortController | undefined;
let active: AbortController | undefined;
let selectionNote = "";

function stopSaving() {
  setAction();
  if (active) {
    active.abort();
    worker.stop();
    active = undefined;
  }
  downloads.reset();
}

function showPhoto(photo: Photo) {
  const { file, preview, row, message, source, error } = photo;
  const matches = source && shouldTurn(filter.value as TurnFilter, source.width, source.height);
  const shown = matches ? turn : noTurn;
  preview.dataset.quarters = String(shown.quarters);
  preview.toggleAttribute("data-flipped", shown.flipped);
  // The large picture above turns too. On its side it is made smaller, to stay inside its place.
  const large = document.querySelectorAll<HTMLElement>(".stage [data-selected] > div")[photos.indexOf(photo)]?.querySelector("canvas");
  if (large) {
    const side = source && shown.quarters % 2 ? Math.min(source.width / source.height, source.height / source.width) : 1;
    large.style.transform = `rotate(${shown.quarters * 90}deg) scale(${shown.flipped ? -side : side}, ${side})`;
  }
  resetImageResult(photo, file);
  if (error) {
    row.dataset.state = "error";
    message.textContent += ` — ${error}`;
  } else if (source && !matches) {
    message.textContent += " — left as it is";
  }
  return source && (shown.quarters || shown.flipped) ? source : undefined;
}

function refresh() {
  stopSaving();
  const changed = photos.flatMap((photo) => {
    const source = showPhoto(photo);
    return source ? [{ photo, source }] : [];
  });
  status.textContent = opening ? `Opening photos… ${selectionNote}`.trim() : selectionNote;
  if (opening || !changed.length) return;

  setAction(async (stop) => {
    active = new AbortController();
    const { signal } = active;
    const choice = turn;
    const jobs = changed.map(({ photo, source }) => ({
      ...pendingImage(photo, photo.file, editedImageName(photo.file, "turned", source.extension)),
      file: photo.file,
    }));
    stop.addEventListener("abort", () => {
      active?.abort();
      downloads.reset();
      for (const { photo } of changed) resetImageResult(photo, photo.file);
    }, { once: true });
    await runImageBatch(jobs, signal, downloads, ({ file }) =>
      runTask<Blob>(worker.start(), "saveTurn", { file, turn: choice }, { signal }), "Could not save this image.");
  });
}

function clearPhotos() {
  opening?.abort();
  stopSaving();
  worker.stop();
  for (const { previewUrl } of photos) {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
  }
  photos = [];
  results.replaceChildren();
}

async function add(selection: FileList | File[]) {
  clearPhotos();
  turn = noTurn;
  selectionNote = selection.length > maxFiles ? `Only the first ${maxFiles} photos will be processed.` : "";
  photos = Array.from(selection).slice(0, maxFiles).map((file) => {
    const result = imageResult(results, file.name);
    const preview = document.createElement("div");
    preview.className = "turn-preview";
    result.row.classList.add("turn-result");
    result.row.prepend(preview);
    return { ...result, file, preview };
  });
  results.hidden = !photos.length;
  opening = new AbortController();
  const { signal } = opening;
  status.textContent = `Opening photos… ${selectionNote}`.trim();
  for (const photo of photos) {
    try {
      const { blob, ...source } = await runTask<TurnPreview>(worker.start(), "openTurnPreview", photo.file, { signal });
      if (signal.aborted) return;
      photo.source = source;
      photo.previewUrl = URL.createObjectURL(blob);
      const image = document.createElement("img");
      image.alt = photo.file.name;
      image.src = photo.previewUrl;
      photo.preview.append(image);
    } catch (error) {
      if (signal.aborted) return;
      photo.error = error instanceof Error ? error.message : "This image could not be opened.";
    }
    showPhoto(photo);
  }
  opening = undefined;
  refresh();
}

settings.addEventListener("click", (event) => {
  const step = (event.target as HTMLElement).closest("button")?.dataset.turn as TurnStep | "reset" | undefined;
  if (!step || !photos.length) return;
  turn = step === "reset" ? noTurn : addTurn(turn, step);
  refresh();
});
filter.addEventListener("change", refresh);
listenForImages(add);
takeFile("/rotate-flip-image").then((file) => {
  if (file && !photos.length) void add([file]);
}).catch(() => {
  if (!photos.length) status.textContent = "Could not check for a file from the homepage. You can add it here.";
});
window.addEventListener("pagehide", (event) => {
  if (!event.persisted) clearPhotos();
});
