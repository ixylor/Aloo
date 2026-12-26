import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { takeFile } from "../../lib/saved-data";
import { photoDetailsSummary } from "../../lib/photo-details";
import { maxFiles } from "../compress-image/types";
import { imageResult, pendingImage, runImageBatch } from "../shared/image-batch";
import { imageWorker, listenForImages } from "../shared/image-client";
import { editedImageName, imageDownloads } from "../shared/image-downloads";

const results = document.querySelector<HTMLElement>("#image-results")!;
const status = document.querySelector<HTMLElement>("#image-status")!;
const worker = imageWorker();
let active: AbortController | undefined;
const downloads = imageDownloads(worker, status, () => active?.signal);
const extensions: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

/** Keeps the file type the name already shows; the photo itself keeps its format. */
function cleanName(file: File) {
  const extension = /.(jpe?g|png|webp)$/i.exec(file.name)?.[1].toLowerCase() ?? extensions[file.type] ?? "jpg";
  return editedImageName(file, "clean", extension === "jpeg" ? "jpg" : extension);
}

function reset() {
  active?.abort();
  active = undefined;
  worker.stop();
  downloads.reset();
}

async function clean(selection: FileList | File[]) {
  reset();
  status.textContent = selection.length > maxFiles ? `Only the first ${maxFiles} photos will be processed.` : "";
  const files = Array.from({ length: Math.min(selection.length, maxFiles) }, (_, index) => selection[index]);
  results.replaceChildren();
  results.hidden = !files.length;
  if (!files.length) return;
  active = new AbortController();
  const { signal } = active;
  const jobs = files.map((file) => ({ ...pendingImage(imageResult(results, file.name), file, cleanName(file)), file }));
  await runImageBatch(jobs, signal, downloads, async (job) => {
    const { blob, details } = await runTask<{ blob: Blob; details: number }>(
      worker.start(), "removeDetails", job.file, { signal });
    job.message.textContent += ` — ${photoDetailsSummary(details)}`;
    return blob;
  }, "Could not read this photo.");
}

listenForImages(clean);
takeFile("/remove-exif").then((file) => {
  if (file && !active) void clean([file]);
}).catch(() => {
  if (!active) status.textContent = "Could not check for a file from the homepage. You can add it here.";
});
window.addEventListener("pagehide", (event) => {
  if (!event.persisted) reset();
});
