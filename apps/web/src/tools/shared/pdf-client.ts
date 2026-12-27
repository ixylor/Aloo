import { outputFiles } from "./output-file";
/** Shared parts of the PDF page tools (merge, split, rotate): the worker, file checks and result rows. */
import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { formatBytes } from "../../lib/format";
import { pageCount } from "../../lib/pdf-pages";
import type { InspectReply } from "../../workers/pdfedit";

let worker: Worker | undefined;

export function pdfWorker() {
  if (!worker) {
    worker = new Worker(new URL("../../workers/pdfedit.ts", import.meta.url), { type: "module" });
    worker.addEventListener("error", stopPdfWorker, { once: true });
    worker.addEventListener("messageerror", stopPdfWorker, { once: true });
  }
  return worker;
}

export function stopPdfWorker() {
  worker?.terminate();
  worker = undefined;
}

export const isPdf = (file: File) => file.type === "application/pdf" || /\.pdf$/i.test(file.name);

/** Opens the PDF in the worker (loading the engine the first time) and counts its pages. */
export async function countPages(file: File, signal?: AbortSignal) {
  return (await runTask<InspectReply>(pdfWorker(), "inspect", { file }, { signal })).pages;
}

export function element<K extends keyof HTMLElementTagNameMap>(tag: K, text = "") {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

export const messageOf = (error: unknown, fallback = "The PDF could not be made.") =>
  error instanceof Error && error.message ? error.message : fallback;

const seconds = (milliseconds: number) =>
  milliseconds < 100 ? "under 0.1" : (milliseconds / 1000).toFixed(1);

/** A result row with a progress bar; `done` and `fail` fill it in. Object URLs are kept in `links`. */
export function resultRow(results: HTMLElement, label: string, links: string[], controller: AbortController) {
  const row = element("article");
  row.className = "result";
  const line = element("p", label);
  const progress = element("progress");
  progress.max = 1;
  progress.setAttribute("aria-label", label);
  const cancel = element("button", "Cancel");
  cancel.type = "button";
  cancel.className = "btn";
  line.setAttribute("role", "status");
  cancel.addEventListener("click", () => {
    controller.abort();
    row.remove();
    if (document.activeElement === document.body) {
      requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-testid="action"]:enabled:not([hidden])')?.focus());
    }
  });
  row.append(line, progress, cancel);
  const watch = new MutationObserver(() => {
    if (row.contains(progress)) return;
    cancel.remove();
    watch.disconnect();
  });
  watch.observe(row, { childList: true });
  results.replaceChildren(row);
  results.hidden = false;

  function link(name: string, blob: Blob) {
    const url = URL.createObjectURL(blob);
    links.push(url);
    const anchor = element("a", `Download ${name}`);
    anchor.className = "download";
    anchor.href = url;
    anchor.download = name;
    outputFiles.set(anchor, blob);
    return anchor;
  }

  return {
    row,
    progress,
    link,
    done(name: string, blob: Blob, pages: number, milliseconds: number) {
      row.dataset.state = "done";
      line.replaceChildren(element("strong", name), ` · ${pageCount(pages)} · ${formatBytes(blob.size)} · made in ${seconds(milliseconds)} s`);
      progress.remove();
      row.append(link(name, blob));
    },
    fail(error: unknown) {
      row.dataset.state = "error";
      line.setAttribute("role", "status");
      line.textContent = messageOf(error);
      progress.remove();
    },
  };
}

export { seconds };
