import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { takeFile } from "../../lib/saved-data";
import { listenForImages } from "../shared/image-client";
import { imageDownloadLinks } from "../shared/image-downloads";
import { latestPhotoResult } from "../shared/latest-photo-result";
import { photoWorker } from "../shared/photo-worker";
import type { FaviconRequest, FaviconResult } from "./types";

const settings = document.querySelector("#favicon-settings")!;
const fit = document.querySelector<HTMLSelectElement>("#favicon-fit")!;
const shape = document.querySelector<HTMLSelectElement>("#favicon-shape")!;
const background = document.querySelector<HTMLSelectElement>("#favicon-background")!;
const colourSetting = document.querySelector<HTMLElement>("#favicon-colour-setting")!;
const colour = document.querySelector<HTMLInputElement>("#favicon-colour")!;
const result = document.querySelector<HTMLElement>("#favicon-result")!;
const status = document.querySelector("#favicon-status")!;
const progress = result.querySelector("progress")!;
const output = document.querySelector<HTMLElement>("#favicon-output")!;
const warning = document.querySelector<HTMLElement>("#favicon-warning")!;
const previews = output.querySelectorAll("img");
const downloads = document.querySelector("#favicon-downloads")!;
const zipStatus = document.querySelector<HTMLElement>("#favicon-zip-status")!;
const lines = document.querySelector<HTMLTextAreaElement>("#favicon-lines")!;
const copyStatus = document.querySelector("#favicon-copy-status")!;
const worker = photoWorker(() => new Worker(new URL("../../workers/favicon-maker.ts", import.meta.url), { type: "module" }));
const latest = latestPhotoResult();
const links = imageDownloadLinks();
let file: File | undefined;
let disposed = false;

function clearResult() {
  latest.cancel();
  output.hidden = true;
  progress.hidden = true;
  status.textContent = copyStatus.textContent = "";
  zipStatus.hidden = true;
  delete result.dataset.state;
  for (const preview of previews) preview.removeAttribute("src");
  downloads.replaceChildren();
  links.reset();
}

function addDownload(blob: Blob, filename: string, label: string) {
  const link = links.add(blob, filename);
  link.textContent = label;
  downloads.append(link);
}

async function prepare(request: FaviconRequest, signal: AbortSignal) {
  progress.hidden = false;
  let icons: FaviconResult;
  try {
    icons = await runTask<FaviconResult>(worker.start(), "render", request, { signal });
    if (signal.aborted) return;
    warning.hidden = !icons.small;
    previews.forEach((preview, index) => { preview.src = links.url(icons.previews[index]); });
    addDownload(icons.ico, "favicon.ico", "Download favicon.ico");
    output.hidden = false;
    result.dataset.state = "done";
  } catch (error) {
    if (!signal.aborted) {
      status.textContent = (error as Error).message;
      result.dataset.state = "error";
    }
    return;
  } finally {
    if (!signal.aborted) progress.hidden = true;
  }

  const webNames = ["icon-192.png", "icon-512.png"];
  const manifest = new Blob([JSON.stringify({ icons: webNames.map((src, index) => ({
    src, sizes: index === 0 ? "192x192" : "512x512", type: "image/png",
  })) }, null, 2)], { type: "application/manifest+json" });
  zipStatus.textContent = "Preparing ZIP…";
  zipStatus.hidden = false;
  try {
    const zip = await runTask<Blob>(worker.start(), "zip", [
      { name: "favicon.ico", blob: icons.ico },
      { name: "favicon-32.png", blob: icons.previews[1] },
      { name: "apple-touch-icon.png", blob: icons.previews[3] },
      ...webNames.map((name, index) => ({ name, blob: icons.webIcons[index] })),
      { name: "site.webmanifest", blob: manifest },
    ], { signal });
    if (!signal.aborted) {
      addDownload(zip, "favicon.zip", "Download all as ZIP");
      zipStatus.hidden = true;
    }
  } catch (error) {
    if (!signal.aborted) {
      zipStatus.textContent = (error as Error).message;
    }
  }
}

function refresh() {
  clearResult();
  colourSetting.hidden = background.value !== "own";
  if (!file) return;
  result.hidden = false;
  const request: FaviconRequest = {
    file, fit: fit.value as FaviconRequest["fit"], shape: shape.value as FaviconRequest["shape"],
    background: colourSetting.hidden ? undefined : colour.value,
  };
  latest.schedule((signal) => {
    signal.addEventListener("abort", () => { progress.hidden = true; }, { once: true });
    return prepare(request, signal);
  });
}

document.querySelector("#favicon-copy")!.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(lines.value);
    copyStatus.textContent = "Copied.";
  } catch {
    lines.select();
    copyStatus.textContent = "Could not copy. The lines are selected so you can copy them.";
  }
});
settings.addEventListener("input", refresh);
listenForImages((files) => {
  if (!files[0]) return;
  file = files[0];
  refresh();
});
takeFile("/favicon-maker").then((incoming) => {
  if (incoming && !file && !disposed) {
    file = incoming;
    refresh();
  }
}).catch(() => {
  if (file || disposed) return;
  result.hidden = false;
  status.textContent = "Could not check for a file from the homepage. You can add it here.";
});
window.addEventListener("pagehide", (event) => {
  if (event.persisted) return;
  disposed = true;
  clearResult();
  worker.stop();
});
