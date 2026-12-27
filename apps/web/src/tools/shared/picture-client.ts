import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { takeFile } from "../../lib/saved-data";
import { listenForImages } from "./image-client";
import { imageDownloadLinks } from "./image-downloads";
import { latestPhotoResult } from "./latest-photo-result";
import { photoWorker } from "./photo-worker";

export const pictureWorker = photoWorker(() => new Worker(new URL("../../workers/picture-cuts.ts", import.meta.url), { type: "module" }));
export const photoFunWorker = photoWorker(() => new Worker(new URL("../../workers/photo-fun.ts", import.meta.url), { type: "module" }));

export function singlePicture(route: string, add: (file: File) => void) {
  const inputStatus = document.querySelector<HTMLElement>("#picture-input-status")!;
  let picked = false;
  listenForImages((files) => {
    const file = files[0];
    if (!file) return;
    picked = true;
    inputStatus.textContent = files.length > 1 ? `Using the first file, ${file.name}.` : file.name;
    add(file);
  });
  takeFile(route).then((file) => {
    if (file && !picked) {
      inputStatus.textContent = file.name;
      add(file);
    }
  }).catch(() => {
    if (!picked) inputStatus.textContent = "Could not check for a file from the homepage. You can add it here.";
  });
}

export function pictureResult(resetExtra?: () => void, worker = pictureWorker) {
  const panel = document.querySelector<HTMLElement>("#picture-result")!;
  const status = panel.querySelector<HTMLElement>("#picture-status")!;
  const downloads = panel.querySelector<HTMLElement>("#picture-downloads")!;
  const progress = panel.querySelector("progress")!;
  const preview = panel.querySelector("img")!;
  const links = imageDownloadLinks();
  const latest = latestPhotoResult();
  let active: AbortSignal | undefined;

  function clear() {
    latest.cancel();
    active = undefined;
    links.reset();
    downloads.replaceChildren();
    resetExtra?.();
    preview.removeAttribute("src");
    preview.hidden = progress.hidden = panel.hidden = true;
    delete panel.dataset.state;
    status.textContent = "";
  }

  function showError(error: unknown) {
    clear();
    panel.hidden = false;
    panel.dataset.state = "error";
    status.textContent = error instanceof Error ? error.message : "Could not prepare the picture. Try another file.";
  }

  return {
    clear,
    showError,
    status,
    get signal() { return active; },
    show(summary: string, image: Blob | undefined, ...output: Node[]) {
      panel.hidden = false;
      if (image) {
        preview.src = links.url(image);
        preview.hidden = false;
      }
      downloads.replaceChildren(...output);
      status.textContent = summary;
      panel.dataset.state = "done";
    },
    link(blob: Blob, name: string) { return links.add(blob, name); },
    schedule<T>(task: string, payload: unknown, show: (value: T) => void) {
      clear();
      latest.schedule(async (signal) => {
        panel.hidden = progress.hidden = false;
        progress.removeAttribute("value");
        status.textContent = "Preparing picture…";
        active = signal;
        signal.addEventListener("abort", () => {
          panel.hidden = progress.hidden = true;
          links.reset();
          downloads.replaceChildren();
        }, { once: true });
        try {
          const value = await runTask<T>(worker.start(), task, payload, {
            signal, onProgress: (fraction) => { progress.value = fraction; },
          });
          if (!signal.aborted) show(value);
        } catch (error) {
          if (!signal.aborted) showError(error);
        } finally {
          if (!signal.aborted) progress.hidden = true;
        }
      });
    },
  };
}
