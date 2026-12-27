import { ask, openPdfWithPassword, pdfForm } from "../shared/pdf-password";

const maxPdfBytes = 50 * 1024 ** 2;

let stopWorker: (() => void) | undefined;

export function stopCardPdfWorker() {
  stopWorker?.();
}

export async function isCardPdf(file: File) {
  return file.type.toLowerCase() === "application/pdf" || /\.pdf$/i.test(file.name)
    || await file.slice(0, 5).text() === "%PDF-";
}

async function askPage(slot: HTMLElement, pages: number, signal: AbortSignal) {
  const form = pdfForm(slot, "page");
  const select = form.querySelector("select")!;
  const options = document.createDocumentFragment();
  for (let page = 1; page <= pages; page++) options.append(new Option(`Page ${page}`, String(page)));
  select.replaceChildren(options);
  return ask(slot, form, select, signal, () => Number(select.value) - 1);
}

export async function drawCardPdf(slot: HTMLElement, file: File, signal: AbortSignal,
  setError: (message: string) => void) {
  if (file.size > maxPdfBytes) throw new Error("Choose a PDF of 50 MB or less.");
  const { pageCount, renderPage, stopPdfRenderWorker } = await import("../../lib/pdf-render-client");
  signal.throwIfAborted();
  stopWorker = stopPdfRenderWorker;
  let password: string | undefined;
  try {
    const opened = await openPdfWithPassword(slot, file, signal, (password) => pageCount(file, { password, signal }), setError);
    if (!opened) return;
    const { pages } = opened;
    password = opened.password;
    signal.throwIfAborted();
    const page = pages > 1 ? await askPage(slot, pages, signal) : 0;
    if (page === undefined) return;
    signal.throwIfAborted();
    return await renderPage(file, page, { dpi: 400, maxPixels: 24_000_000, password, signal });
  } finally {
    password = undefined;
  }
}
