import { runTask } from "../../../../../packages/worker-runtime/src/index";
import type { ZipEntry } from "../compress-image/types";
import type { imageWorker } from "./image-client";

export function imageDownloads(worker: ReturnType<typeof imageWorker>, status: HTMLElement,
  currentSignal: () => AbortSignal | undefined) {
  const zip = document.querySelector<HTMLElement>("#image-zip")!;
  const zipButton = zip.querySelector("button")!;
  const urls = new Set<string>();
  let outputs: ZipEntry[] = [];
  let zipBlob: Blob | undefined;
  let zipUrl: string | undefined;
  let zipExpiry: ReturnType<typeof setTimeout> | undefined;

  function releaseDownloads() {
    for (const url of urls) URL.revokeObjectURL(url);
    urls.clear();
    releaseZipUrl();
    zipBlob = undefined;
    zipButton.disabled = false;
  }

  function releaseZipUrl() {
    clearTimeout(zipExpiry);
    if (zipUrl) URL.revokeObjectURL(zipUrl);
    zipUrl = undefined;
  }

  function download(blob: Blob, name: string, label: string) {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    urls.add(link.href);
    link.download = name;
    link.textContent = label;
    link.className = "download";
    return link;
  }

  zipButton.addEventListener("click", async () => {
    const signal = currentSignal();
    if (!signal || signal.aborted || zipButton.disabled) return;
    zipButton.disabled = true;
    try {
      const blob = zipBlob ?? await runTask<Blob>(worker.start(), "zip", outputs, { signal });
      if (signal.aborted) return;
      zipBlob = blob;
      zipUrl ??= URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = zipUrl;
      link.download = "alloo-images.zip";
      link.click();
      clearTimeout(zipExpiry);
      zipExpiry = setTimeout(releaseZipUrl, 60_000);
    } catch {
      if (!signal.aborted) status.textContent = "Could not make the ZIP. You can still download each image.";
    } finally {
      if (!signal.aborted) zipButton.disabled = false;
    }
  });

  return {
    reset() {
      releaseDownloads();
      outputs = [];
      zip.hidden = true;
    },
    add(blob: Blob, name: string) {
      outputs.push({ name, blob });
      return download(blob, name, "Download");
    },
    finish() { zip.hidden = outputs.length < 2; },
  };
}
