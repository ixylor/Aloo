import { setAction } from "../shared/file-steps";
import { runTask } from "../../../../../packages/worker-runtime/src/index";
import type { CoverStyle } from "../../lib/hide-details";
import { takeFile } from "../../lib/saved-data";
import type { HiddenImage } from "../../workers/hide-details";
import { editCoverBoxes } from "../shared/cover-boxes";
import { listenForImages } from "../shared/image-client";
import { editedImageName, imageDownloadLinks } from "../shared/image-downloads";

type Picture = { width: number; height: number; blob: Blob; extension: string };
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
let file: File | undefined;
let picture: Picture | undefined;
let worker: Worker | undefined;
let readyWorker: Worker | undefined;
let selection: AbortController | undefined;
let originalUrl: string | undefined;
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
  setAction();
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
  if (!editor.boxes.length || !picture || !file || !selection) return;
  const version = revision;
  const image = picture;
  const input = file;
  const request = { boxes: editor.boxes, style: select.value as CoverStyle };
  const current = () => version === revision;
  setAction((signal) => {
    signal.addEventListener("abort", () => { result.hidden = true; }, { once: true });
    const progress = document.createElement("progress");
    progress.setAttribute("aria-label", "Preparing picture");
    delete result.dataset.state;
    result.replaceChildren(progress);
    result.hidden = false;
    // Finish an in-progress save before starting another full-size canvas.
    pending = pending.then(async () => {
      if (signal.aborted || !current()) return;
      try {
        const port = worker ?? startWorker();
        if (port !== readyWorker) {
          await runTask(port, "openPicture", input, { signal });
          if (port === worker) readyWorker = port;
        }
        if (signal.aborted || !current()) return;
        const output = await runTask<HiddenImage>(port, "savePicture", request, { signal });
        if (signal.aborted || !current()) return;
        if (output.preview) {
          covered.src = downloads.url(output.preview);
          await covered.decode();
          if (signal.aborted || !current()) return;
          covered.hidden = false;
          stage.dataset.preview = "";
        }
        const name = editedImageName(input, "hidden", image.extension);
        const link = downloads.add(output.blob, name);
        link.textContent = `Download ${image.extension.toUpperCase()}`;
        result.dataset.state = "done";
        result.replaceChildren(link);
      } catch (error) {
        if (!signal.aborted && current()) showError(error);
      }
    });
    return pending;
  });
}

const editor = editCoverBoxes({ stage, surface: original, add, limit, list, change: scheduleSave, begin: clearResult });
select.addEventListener("change", () => {
  stage.dataset.style = select.value;
  warning.hidden = select.value !== "squares";
  if (!editor.dragging) scheduleSave();
  else clearResult();
});

function resetPicture() {
  selection?.abort();
  worker?.terminate();
  worker = readyWorker = undefined;
  pending = Promise.resolve();
  clearResult();
  picture = undefined;
  editor.show();
  settings.hidden = true;
  note.hidden = true;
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
    editor.show(image);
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
