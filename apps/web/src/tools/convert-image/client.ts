import { setAction } from "../shared/file-steps";
import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { sizeNote } from "../../lib/convert-note";
import { takeFile } from "../../lib/saved-data";
import { maxFiles } from "../compress-image/types";
import { imageResult, pendingImage, runImageBatch } from "../shared/image-batch";
import { imageWorker, listenForImages } from "../shared/image-client";
import { imageDownloads, imageStem } from "../shared/image-downloads";

const formats = [
  { extension: "jpg", type: "image/jpeg", label: "JPG" },
  { extension: "png", type: "image/png", label: "PNG" },
  { extension: "webp", type: "image/webp", label: "WebP" },
  { extension: "avif", type: "image/avif", label: "AVIF" },
] as const;
const cacheKey = "alloo:convert-formats";
const format = document.querySelector<HTMLSelectElement>("#convert-format")!;
const results = document.querySelector<HTMLElement>("#image-results")!;
const status = document.querySelector<HTMLElement>("#image-status")!;
const worker = imageWorker();
let active: AbortController | undefined;
let files: File[] = [];
let selectionNote = "";
let supported: readonly (typeof formats)[number][] = [];
const downloads = imageDownloads(worker, status, () => active?.signal);

async function supportedFormats() {
  try {
    const cached = sessionStorage.getItem(cacheKey);
    if (cached !== null) return formats.filter(({ extension }) => cached.split(",").includes(extension));
  } catch {
    // The tool can still run when storage is blocked.
  }
  if (typeof OffscreenCanvas === "undefined") return [];
  const canvas = new OffscreenCanvas(1, 1);
  if (!canvas.getContext("2d")) return [];
  const probes = await Promise.allSettled(formats.map(({ type }) => canvas.convertToBlob({ type })));
  const available = formats.filter(({ type }, index) => {
    const probe = probes[index];
    return probe.status === "fulfilled" && probe.value.type === type;
  });
  try {
    sessionStorage.setItem(cacheKey, available.map(({ extension }) => extension).join(","));
  } catch {
    // Reuse the result on this page even when it cannot be saved.
  }
  return available;
}

function reset() {
  active?.abort();
  active = undefined;
  worker.stop();
  downloads.reset();
}

function refresh() {
  reset();
  results.replaceChildren();
  results.hidden = true;
  const selected = supported.find(({ extension }) => extension === format.value);
  setAction(selected && files.length ? (signal) => convert(selected, signal) : undefined,
    selected ? `Convert to ${selected.label}` : undefined);
}

async function convert(selected: (typeof formats)[number], stop: AbortSignal) {
  results.replaceChildren();
  stop.addEventListener("abort", () => {
    reset();
    results.hidden = true;
    results.replaceChildren();
  }, { once: true });
  status.textContent = selectionNote;
  results.hidden = false;
  active = new AbortController();
  const { signal } = active;
  const jobs = files.map((file) => {
    const name = `${imageStem(file)}.${selected.extension}`;
    return { ...pendingImage(imageResult(results, name), file, name), file };
  });
  await runImageBatch(jobs, signal, downloads, ({ file }) =>
    runTask<Blob>(worker.start(), "convert", { file, type: selected.type }, { signal }), "Could not convert this image.",
    ({ file }, blob) => sizeNote(file.size, blob.size, selected.extension));
}

function sameFormat(file: File, type: string) {
  return file.type === type || (type === "image/jpeg" && file.type === "image/jpg");
}

function showFormats() {
  const value = format.value;
  format.replaceChildren(...supported.map(({ label, extension, type }) => new Option(
    files.length && files.every((file) => sameFormat(file, type)) ? `${label} (same format, saves again)` : label,
    extension,
  )));
  if (value) format.value = value;
}

function add(selection: FileList | File[]) {
  selectionNote = selection.length > maxFiles ? `Only the first ${maxFiles} images will be processed.` : "";
  files = Array.from({ length: Math.min(selection.length, maxFiles) }, (_, index) => selection[index]);
  showFormats();
  refresh();
}

listenForImages(add);
format.addEventListener("change", refresh);
takeFile("/convert-image").then((file) => {
  if (file && !files.length) add([file]);
}).catch(() => {
  if (!files.length) {
    status.textContent = "Could not check for a file from the homepage. You can add it here.";
  }
});
window.addEventListener("pagehide", (event) => {
  if (!event.persisted) reset();
});

supportedFormats().catch(() => []).then((available) => {
  supported = available;
  showFormats();
  format.disabled = !available.length;
  if (format.disabled) status.textContent = "This browser cannot save images. Try another browser.";
  else refresh();
});
