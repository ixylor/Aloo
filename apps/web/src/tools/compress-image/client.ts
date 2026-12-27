import { setAction } from "../shared/file-steps";
import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { formatBytes, parseSize } from "../../lib/format";
import { takeFile } from "../../lib/saved-data";
import { maxFiles, type FormatChoice, type CompressedImage } from "./types";

import { imageWorker, listenForImages } from "../shared/image-client";
import { imageDownloads, imageStem } from "../shared/image-downloads";

const target = document.querySelector<HTMLInputElement>("#target")!;
const format = document.querySelector<HTMLSelectElement>("#image-format")!;
const sizes = document.querySelectorAll<HTMLButtonElement>("[data-size]");
const results = document.querySelector<HTMLElement>("#image-results")!;
const status = document.querySelector<HTMLElement>("#image-status")!;
const extensions: Record<string, string> = { "image/jpeg": "jpg", "image/webp": "webp", "image/png": "png" };
let files: File[] = [];
const worker = imageWorker();
let active: AbortController | undefined;
const downloads = imageDownloads(worker, status, () => active?.signal);

function selectQuickSize(bytes = parseSize(target.value)) {
  for (const button of sizes) {
    button.setAttribute("aria-pressed", String(bytes === parseSize(button.dataset.size!)));
  }
}

function line(text: string) {
  const element = document.createElement("p");
  element.textContent = text;
  return element;
}

function photoError(row: HTMLElement, file: File, message: string) {
  row.dataset.state = "error";
  const choose = document.createElement("button");
  choose.type = "button";
  choose.className = "btn main";
  choose.textContent = "Choose another photo";
  choose.addEventListener("click", () => document.querySelector<HTMLInputElement>("#images")?.click());
  const photo = document.createElement("div");
  photo.dataset.potatoPhotoSlot = "";
  row.replaceChildren(line("This photo could not be opened"), line(file.name), line(message), choose, photo);
}

function showResult(row: HTMLElement, file: File, result: CompressedImage, bytes: number) {
  const { blob, width, height, seconds, hitTarget, usesTarget, keptOriginal } = result;
  row.dataset.state = hitTarget ? "done" : "missed";
  const saved = Math.round((1 - blob.size / file.size) * 100);
  const change = saved > 0 ? `${saved}% smaller` : blob.size > file.size ? "Larger than the original" : "About the same size";
  const sizeNote = usesTarget && hitTarget ? ` · ${blob.size === bytes ? "at" : "under"} ${formatBytes(bytes)}` : "";
  const name = keptOriginal ? file.name : `${imageStem(file)}.${extensions[blob.type]}`;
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
  row.append(downloads.add(blob, name));
}

function refresh() {
  active?.abort();
  worker.stop();
  downloads.reset();
  results.replaceChildren();
  results.hidden = true;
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
  const subject = files.length > 1 ? ` ${Math.min(files.length, maxFiles)} photos` : "";
  const label = needsTarget ? `Compress${subject} to ${bytes ? formatBytes(bytes) : target.value}` : `Save${subject} as PNG`;
  setAction(files.length && !invalid ? (signal) => compress(selected, bytes, signal) : undefined, label);

}

async function compress(selected: FormatChoice, bytes: number, signal: AbortSignal) {
  const controller = new AbortController();
  active = controller;
  signal.addEventListener("abort", () => {
    controller.abort();
    worker.stop();
    downloads.reset();
    results.hidden = true;
    results.replaceChildren();
  }, { once: true });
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
      instance = worker.start();
      const result = await runTask<CompressedImage>(instance, "compress", { file, format: selected, targetBytes: bytes }, {
        signal: controller.signal,
        onProgress: (value) => { progress.value = value; },
      });
      if (controller.signal.aborted) return;
      showResult(row, file, result, bytes);
    } catch (error) {
      if (controller.signal.aborted) return;
      if (!instance || instance !== worker.current) {
        for (const pending of batch.slice(index)) {
          photoError(pending.row, pending.file, "Something went wrong with this photo. Try again.");
        }
        break;
      }
      photoError(row, file, error instanceof Error ? error.message : "Part of this file may be missing. Get the photo again, then add the new copy.");
    }
  }
  downloads.finish();
}

function add(selection: FileList | File[]) {
  if (!selection.length) return;
  files = Array.from(selection);
  refresh();
}

listenForImages(add);
target.addEventListener("input", refresh);
format.addEventListener("change", refresh);
for (const button of sizes) button.addEventListener("click", () => {
  target.value = button.dataset.size!;
  refresh();
});

takeFile("/compress-image").then((file) => {
  if (file && !files.length) add([file]);
}).catch(() => {
  if (!files.length) status.textContent = "Could not check for a file from the homepage. You can add it here.";
});

window.addEventListener("pagehide", (event) => {
  if (event.persisted) return;
  active?.abort();
  worker.stop();
  downloads.reset();
});
