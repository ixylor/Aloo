import { outputFiles } from "./output-file";
import { runTask } from "../../../../../packages/worker-runtime/src/index";
import type { ZipEntry } from "../compress-image/types";
import type { imageWorker } from "./image-client";

export function imageStem(file: File) {
  const dot = file.name.lastIndexOf(".");
  return (dot > 0 ? file.name.slice(0, dot) : file.name) || "image";
}

export function editedImageName(file: File, suffix: string, extension: string) {
  const ext = extension === "jpg" && /\.jpeg$/i.test(file.name) ? "jpeg" : extension;
  return `${imageStem(file)}-${suffix}.${ext}`;
}

export function imageDownloadLinks() {
  const urls = new Set<string>();
  function url(blob: Blob) {
    const address = URL.createObjectURL(blob);
    urls.add(address);
    return address;
  }
  return {
    url,
    add(blob: Blob, name: string) {
      const link = document.createElement("a");
      link.href = url(blob);
      link.download = name;
      outputFiles.set(link, blob);
      link.textContent = "Download";
      link.className = "download";
      return link;
    },
    reset() {
      for (const url of urls) URL.revokeObjectURL(url);
      urls.clear();
    },
  };
}

export function imageDownloads(worker: Pick<ReturnType<typeof imageWorker>, "start">, status: HTMLElement,
  currentSignal: () => AbortSignal | undefined, filename = () => "alloo-images.zip") {
  const zip = document.querySelector<HTMLElement>("#image-zip")!;
  const zipButton = zip.querySelector("button")!;
  const links = imageDownloadLinks();
  let outputs: ZipEntry[] = [];
  let zipBlob: Blob | undefined;
  let zipUrl: string | undefined;
  let zipExpiry: ReturnType<typeof setTimeout> | undefined;

  function releaseDownloads() {
    links.reset();
    releaseZipUrl();
    zipBlob = undefined;
    zipButton.disabled = false;
  }

  function releaseZipUrl() {
    clearTimeout(zipExpiry);
    if (zipUrl) URL.revokeObjectURL(zipUrl);
    zipUrl = undefined;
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
      link.download = filename();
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
      return links.add(blob, name);
    },
    finish() { zip.hidden = outputs.length < 2; },
  };
}
