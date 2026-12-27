import { setAction } from "./file-steps";
import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { pendingImage, resetImageResult, runImageBatch, type imageResult } from "./image-batch";
import { imageWorker } from "./image-client";
import { editedImageName, imageDownloads } from "./image-downloads";

export type EditPhoto = ReturnType<typeof imageResult> & { file: File };

export function imageEditBatch(status: HTMLElement, task: string, suffix: string,
  waitForPreview: () => Promise<void> | undefined) {
  const worker = imageWorker();
  const downloads = imageDownloads(worker, status, () => saving?.signal);
  let saving: AbortController | undefined;

  function stop() {
    setAction();
    if (saving) {
      saving.abort();
      worker.stop();
      saving = undefined;
    }
    downloads.reset();
  }

  function refresh<Settings>(photos: EditPhoto[], settings: Settings | undefined) {
    stop();
    for (const photo of photos) resetImageResult(photo, photo.file);
    if (!photos.length || settings === undefined) return;

    setAction(async (stopSignal) => {
      saving = new AbortController();
      const { signal } = saving;
      stopSignal.addEventListener("abort", () => {
        saving?.abort();
        worker.stop();
        downloads.reset();
        for (const photo of photos) resetImageResult(photo, photo.file);
      }, { once: true });
      await waitForPreview();
      if (signal.aborted) return;
      const jobs = photos.map((photo) => ({ ...pendingImage(photo, photo.file), file: photo.file }));
      await runImageBatch(jobs, signal, downloads, async ({ file }) => {
        const { blob, extension } = await runTask<{ blob: Blob; extension: string }>(
          worker.start(), task, { file, settings }, { signal });
        return { blob, name: editedImageName(file, suffix, extension) };
      }, "Could not save this image.");
    });
  }

  return { refresh, stop };
}
