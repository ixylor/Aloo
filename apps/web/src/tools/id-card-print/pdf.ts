const maxPdfBytes = 50 * 1024 ** 2;

let stopWorker: (() => void) | undefined;

export function stopCardPdfWorker() {
  stopWorker?.();
}

export async function isCardPdf(file: File) {
  return file.type.toLowerCase() === "application/pdf" || /\.pdf$/i.test(file.name)
    || await file.slice(0, 5).text() === "%PDF-";
}

function ask<T>(slot: HTMLElement, form: HTMLFormElement, field: HTMLElement, signal: AbortSignal, read: () => T) {
  signal.throwIfAborted();
  const cancelButton = form.querySelector<HTMLButtonElement>("[data-cancel]")!;
  return new Promise<T | undefined>((resolve) => {
    function finish(value?: T) {
      form.reset();
      form.remove();
      form.removeEventListener("submit", submit);
      cancelButton.removeEventListener("click", cancel);
      signal.removeEventListener("abort", cancel);
      resolve(value);
    }
    function cancel() { finish(); }
    function submit(event: SubmitEvent) {
      event.preventDefault();
      finish(read());
    }
    form.addEventListener("submit", submit);
    cancelButton.addEventListener("click", cancel);
    signal.addEventListener("abort", cancel, { once: true });
    slot.querySelector("[data-file-error]")!.after(form);
    field.focus();
  });
}

function pdfForm(slot: HTMLElement, kind: "password" | "page") {
  const template = slot.querySelector<HTMLTemplateElement>(`template[data-pdf-${kind}]`)!;
  return template.content.querySelector("form")!.cloneNode(true) as HTMLFormElement;
}

async function askPassword(slot: HTMLElement, signal: AbortSignal) {
  const form = pdfForm(slot, "password");
  const password = form.querySelector<HTMLInputElement>("input[type=password]")!;
  const show = form.querySelector<HTMLInputElement>("input[type=checkbox]")!;
  function toggle() { password.type = show.checked ? "text" : "password"; }
  show.addEventListener("change", toggle);
  try {
    return await ask(slot, form, password, signal, () => password.value);
  } finally {
    password.type = "password";
    show.removeEventListener("change", toggle);
  }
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
  const { pageCount, PdfRenderError, renderPage, stopPdfRenderWorker } = await import("../../lib/pdf-render-client");
  signal.throwIfAborted();
  stopWorker = stopPdfRenderWorker;
  let pages: number;
  let password: string | undefined;
  const status = slot.querySelector("[data-file-status]")!;
  try {
    try {
      pages = await pageCount(file, { signal });
    } catch (error) {
      if (!(error instanceof PdfRenderError) || error.code !== "password-needed") throw error;
      for (;;) {
        status.textContent = `${file.name} needs its password.`;
        password = await askPassword(slot, signal);
        if (password === undefined) return;
        signal.throwIfAborted();
        status.textContent = `Opening ${file.name}…`;
        setError("");
        try {
          pages = await pageCount(file, { password, signal });
          break;
        } catch (retryError) {
          password = undefined;
          if (!(retryError instanceof PdfRenderError)
            || (retryError.code !== "wrong-password" && retryError.code !== "password-needed")) throw retryError;
          setError("That password is not right. Capital and small letters must match.");
        }
      }
    }
    signal.throwIfAborted();
    const page = pages > 1 ? await askPage(slot, pages, signal) : 0;
    if (page === undefined) return;
    signal.throwIfAborted();
    return await renderPage(file, page, { dpi: 400, maxPixels: 24_000_000, password, signal });
  } finally {
    password = undefined;
  }
}
