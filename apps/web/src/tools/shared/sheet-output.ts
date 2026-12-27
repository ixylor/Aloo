import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { save } from "../../lib/save";
import type { SheetExport, SheetOutput } from "./sheet-types";

export function sheetOutput({ preview, print, jpg, pdf, actionStatus, startWorker, filename }: {
  preview: HTMLImageElement;
  print: HTMLButtonElement;
  jpg: HTMLButtonElement;
  pdf: HTMLButtonElement;
  actionStatus: HTMLElement;
  startWorker: () => Worker;
  filename: string;
}) {
  const printPages = document.querySelector<HTMLElement>("[data-print-pages]")!;
  // The page policy blocks added style elements. A constructed style sheet is allowed.
  const pageRule = new CSSStyleSheet();
  document.adoptedStyleSheets.push(pageRule);
  let current: SheetOutput | undefined;
  let action: AbortController | undefined;
  let urls: string[] = [];

  function lockActions(disabled: boolean) {
    print.disabled = jpg.disabled = pdf.disabled = disabled;
  }

  function actionMessage(message: string) {
    actionStatus.textContent = message;
    actionStatus.hidden = !message;
  }

  function clear() {
    action?.abort();
    current = undefined;
    lockActions(true);
    actionMessage("");
    preview.hidden = true;
    preview.removeAttribute("src");
    printPages.replaceChildren();
    pageRule.replaceSync("");
    for (const url of urls) URL.revokeObjectURL(url);
    urls = [];
  }

  function show(output: SheetOutput) {
    urls = output.sheets.map((blob) => URL.createObjectURL(blob));
    preview.src = urls[0];
    preview.hidden = false;
    const { width, height } = output.paper;
    printPages.style.setProperty("--sheet-width", `${width}mm`);
    printPages.style.setProperty("--sheet-height", `${height}mm`);
    pageRule.replaceSync(`@page { size: ${width}mm ${height}mm; margin: 0; }`);
    printPages.replaceChildren(...urls.map((src) => {
      const image = document.createElement("img");
      image.alt = "";
      image.dataset.printSheet = "";
      image.src = src;
      return image;
    }));
    current = output;
    lockActions(false);
  }

  async function useSheets(use: (output: SheetOutput, signal: AbortSignal) => void | Promise<void>) {
    if (!current) return;
    action?.abort();
    action = new AbortController();
    const { signal } = action;
    lockActions(true);
    actionMessage("");
    try {
      await use(current, signal);
    } catch (error) {
      if (!signal.aborted) actionMessage((error as Error).message);
    } finally {
      if (!signal.aborted) lockActions(false);
    }
  }

  async function download(output: SheetOutput, format: SheetExport["format"], signal: AbortSignal) {
    actionMessage(format === "pdf" ? "Preparing PDF…" : "Packing JPGs…");
    const request: SheetExport = { ...output, format, filename };
    const blob = await runTask<Blob>(startWorker(), "export", request, { signal });
    if (!signal.aborted) {
      save(blob, `${filename}.${format}`);
      actionMessage("");
    }
  }

  print.addEventListener("click", () => void useSheets(async (_, signal) => {
    await Promise.all(Array.from(printPages.querySelectorAll("img"), (image) => image.decode()));
    if (!signal.aborted) window.print();
  }));
  jpg.addEventListener("click", () => void useSheets((output, signal) => {
    if (output.sheets.length === 1) save(output.sheets[0], `${filename}.jpg`);
    else return download(output, "zip", signal);
  }));
  pdf.addEventListener("click", () => void useSheets((output, signal) => download(output, "pdf", signal)));
  return { clear, show };
}

export function sheetWorker(create: () => Worker) {
  let worker: Worker | undefined;
  function stop() {
    worker?.terminate();
    worker = undefined;
  }
  return {
    stop,
    start() {
      if (!worker) {
        worker = create();
        worker.addEventListener("error", stop, { once: true });
        worker.addEventListener("messageerror", stop, { once: true });
      }
      return worker;
    },
  };
}
