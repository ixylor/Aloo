import { formatBytes } from "../../lib/format";
import type { imageDownloads } from "./image-downloads";

export function imageResult(results: HTMLElement, text: string) {
  const row = document.createElement("article");
  row.className = "result";
  const message = document.createElement("p");
  message.textContent = text;
  row.append(message);
  results.append(row);
  return { row, message };
}

export function resetImageResult({ row, message }: ReturnType<typeof imageResult>, file: File) {
  row.querySelectorAll("progress, .download").forEach((element) => element.remove());
  delete row.dataset.state;
  message.textContent = file.name;
}

export function pendingImage(result: ReturnType<typeof imageResult>, file: File, name = file.name) {
  const progress = document.createElement("progress");
  progress.setAttribute("aria-label", `Preparing ${file.name}`);
  result.row.append(progress);
  return { ...result, name, progress };
}

export async function runImageBatch<Job extends ReturnType<typeof pendingImage>>(
  jobs: Job[], signal: AbortSignal, downloads: ReturnType<typeof imageDownloads>,
  process: (job: Job) => Promise<Blob | { blob: Blob; name: string }>, fallback: string,
  note?: (job: Job, blob: Blob) => string,
) {
  for (const job of jobs) {
    if (signal.aborted) return;
    const { row, message, name, progress } = job;
    try {
      const saved = await process(job);
      if (signal.aborted) return;
      const { blob, name: downloadName } = saved instanceof Blob ? { blob: saved, name } : saved;
      row.dataset.state = "done";
      message.textContent += ` · ${formatBytes(blob.size)}`;
      const extra = note?.(job, blob);
      if (extra) {
        const detail = document.createElement("p");
        detail.textContent = extra;
        message.after(detail);
      }
      row.append(downloads.add(blob, downloadName));
    } catch (error) {
      if (signal.aborted) return;
      row.dataset.state = "error";
      message.textContent += ` — ${error instanceof Error ? error.message : fallback}`;
    }
    progress.remove();
  }
  downloads.finish();
}
