import { PdfRenderError } from "../../../../../engines/pdfrender/js/errors";

export function ask<T>(slot: HTMLElement, form: HTMLFormElement, field: HTMLElement, signal: AbortSignal, read: () => T) {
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

export function pdfForm(slot: HTMLElement, kind: "password" | "page") {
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

export async function openPdfWithPassword(slot: HTMLElement, file: File, signal: AbortSignal,
  readPages: (password?: string) => Promise<number>, setError: (message: string) => void) {
  let pages: number;
  let password: string | undefined;
  const status = slot.querySelector("[data-file-status]")!;
  try {
    pages = await readPages();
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
        pages = await readPages(password);
        break;
      } catch (retryError) {
        password = undefined;
        if (!(retryError instanceof PdfRenderError)
          || (retryError.code !== "wrong-password" && retryError.code !== "password-needed")) throw retryError;
        setError("That password is not right. Capital and small letters must match.");
      }
    }
  }
  return { pages, password };
}
