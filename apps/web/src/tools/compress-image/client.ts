import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { formatBytes, parseSize } from "../../lib/format";
import { takeFile } from "../../lib/saved-data";
import { maxFiles, type FormatChoice, type CompressedImage, type ZipEntry } from "./types";

const picker = document.querySelector<HTMLInputElement>("#images")!;
const drop = document.querySelector<HTMLElement>("#drop-image")!;
const target = document.querySelector<HTMLInputElement>("#target")!;
const format = document.querySelector<HTMLSelectElement>("#image-format")!;
const sizes = document.querySelectorAll<HTMLButtonElement>("[data-size]");
const results = document.querySelector<HTMLElement>("#image-results")!;
const status = document.querySelector<HTMLElement>("#image-status")!;
const zip = document.querySelector<HTMLElement>("#image-zip")!;
const zipButton = zip.querySelector("button")!;
const urls = new Set<string>();
const extensions: Record<string, string> = { "image/jpeg": "jpg", "image/webp": "webp", "image/png": "png" };
let files: File[] = [];
let outputs: ZipEntry[] = [];
let zipBlob: Blob | undefined;
let zipUrl: string | undefined;
let zipExpiry: ReturnType<typeof setTimeout> | undefined;
let worker: Worker | undefined;
let active: AbortController | undefined;
let debounce: ReturnType<typeof setTimeout>;

function selectQuickSize(bytes = parseSize(target.value)) {
  for (const button of sizes) {
    button.setAttribute("aria-pressed", String(bytes === parseSize(button.dataset.size!)));
  }
}

function useWorker() {
  if (!worker) {
    const instance = new Worker(new URL("../../workers/compress-image.ts", import.meta.url), { type: "module" });
    const reset = () => {
      instance.terminate();
      if (worker === instance) worker = undefined;
    };
    instance.addEventListener("error", reset, { once: true });
    instance.addEventListener("messageerror", reset, { once: true });
    worker = instance;
  }
  return worker;
}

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

function line(text: string) {
  const element = document.createElement("p");
  element.textContent = text;
  return element;
}

function showResult(row: HTMLElement, file: File, result: CompressedImage, bytes: number) {
  const { blob, width, height, seconds, hitTarget, usesTarget, keptOriginal } = result;
  row.dataset.state = hitTarget ? "done" : "error";
  const saved = Math.round((1 - blob.size / file.size) * 100);
  const change = saved > 0 ? `${saved}% smaller` : blob.size > file.size ? "Larger than the original" : "About the same size";
  const sizeNote = usesTarget && hitTarget ? ` · ${blob.size === bytes ? "at" : "under"} ${formatBytes(bytes)}` : "";
  const name = keptOriginal ? file.name : `${file.name.replace(/\.[^.]+$/, "") || "image"}.${extensions[blob.type]}`;
  row.replaceChildren(
    line(`${file.name}: ${formatBytes(file.size)} → ${formatBytes(blob.size)}`),
    line(`${change}${sizeNote} · ${width} × ${height} · ${seconds.toFixed(1)} s`),
  );
  if (keptOriginal) {
    row.append(line(hitTarget && usesTarget
      ? "Already smaller than your target, kept as it is"
      : "Kept the original image because saving it again would make the file larger."));
  }
  if (!hitTarget) row.append(line(`Could not get under ${formatBytes(bytes)} at a readable quality. The closest is ${formatBytes(blob.size)}.`));
  outputs.push({ name, blob });
  row.append(download(blob, name, "Download"));
}

async function compress() {
  clearTimeout(debounce);
  active?.abort();
  releaseDownloads();
  outputs = [];
  results.replaceChildren();
  results.hidden = true;
  zip.hidden = true;
  const selected = format.value as FormatChoice;
  const bytes = parseSize(target.value) ?? 0;
  selectQuickSize(bytes);
  const needsTarget = selected !== "image/png" &&
    (selected !== "same" || !files.length || files.some((file) => file.type !== "image/png"));
  target.disabled = !needsTarget;
  for (const button of sizes) button.disabled = !needsTarget;
  const invalid = needsTarget && bytes < 1;
  target.setAttribute("aria-invalid", String(invalid));
  status.textContent = invalid ? "Enter a target size, such as 50 KB." : "";
  if (!files.length || invalid) return;

  const controller = new AbortController();
  active = controller;
  results.hidden = false;
  if (files.length > maxFiles) status.textContent = `Only the first ${maxFiles} images will be processed.`;
  const batch = files.slice(0, maxFiles).map((file) => {
    const row = document.createElement("article");
    row.className = "result";
    const progress = document.createElement("progress");
    progress.value = 0;
    progress.max = 100;
    progress.setAttribute("aria-label", `Progress for ${file.name}`);
    const message = line(`${file.name}: waiting`);
    row.append(message, progress);
    results.append(row);
    return { file, row, progress, message };
  });
  for (const [index, { file, row, progress, message }] of batch.entries()) {
    if (controller.signal.aborted) return;
    message.textContent = `${file.name}: working…`;
    let instance: Worker | undefined;
    try {
      instance = useWorker();
      const result = await runTask<CompressedImage>(instance, "compress", { file, format: selected, targetBytes: bytes }, {
        signal: controller.signal,
        onProgress: (value) => { progress.value = value; },
      });
      if (controller.signal.aborted) return;
      showResult(row, file, result, bytes);
    } catch (error) {
      if (controller.signal.aborted) return;
      if (!instance || instance !== worker) {
        for (const pending of batch.slice(index)) {
          pending.row.dataset.state = "error";
          pending.row.replaceChildren(line(`${pending.file.name}: Something went wrong with this photo. Try again.`));
        }
        break;
      }
      row.dataset.state = "error";
      row.replaceChildren(line(`${file.name}: ${error instanceof Error ? error.message : "Could not prepare this image."}`));
    }
  }
  zip.hidden = outputs.length < 2;
}

function add(selection: FileList | File[]) {
  if (!selection.length) return;
  files = Array.from(selection);
  void compress();
}

picker.addEventListener("change", () => {
  if (picker.files) add(picker.files);
  picker.value = "";
});
drop.addEventListener("dragover", (event) => {
  if (!event.dataTransfer?.types.includes("Files")) return;
  event.preventDefault();
  drop.dataset.drag = "";
});
drop.addEventListener("dragleave", () => { delete drop.dataset.drag; });
drop.addEventListener("drop", (event) => {
  delete drop.dataset.drag;
  if (event.dataTransfer?.files.length) {
    event.preventDefault();
    add(event.dataTransfer.files);
  }
});
document.addEventListener("paste", (event) => {
  const pasted = Array.from(event.clipboardData?.files ?? []).filter((file) => file.type.startsWith("image/"));
  if (!pasted.length) return;
  event.preventDefault();
  add(pasted);
});
target.addEventListener("input", () => {
  selectQuickSize();
  active?.abort();
  clearTimeout(debounce);
  releaseDownloads();
  results.hidden = true;
  zip.hidden = true;
  debounce = setTimeout(compress, 250);
});
format.addEventListener("change", compress);
for (const button of sizes) button.addEventListener("click", () => {
  target.value = button.dataset.size!;
  void compress();
});

zipButton.addEventListener("click", async () => {
  const signal = active?.signal;
  if (!signal || signal.aborted || zipButton.disabled) return;
  zipButton.disabled = true;
  try {
    const blob = zipBlob ?? await runTask<Blob>(useWorker(), "zip", outputs, { signal });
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

takeFile("/compress-image").then((file) => {
  if (file && !files.length) add([file]);
}).catch(() => {
  if (!files.length) status.textContent = "Could not check for a file from the homepage. You can add it here.";
});

window.addEventListener("pagehide", (event) => {
  if (event.persisted) return;
  active?.abort();
  worker?.terminate();
  releaseDownloads();
});
