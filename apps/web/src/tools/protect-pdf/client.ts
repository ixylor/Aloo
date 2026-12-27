import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { editedName } from "../../lib/pdf-pages";
import { pdfWorker, resultRow, stopPdfWorker } from "../shared/pdf-client";
import { singlePdf } from "../shared/single-pdf";
import type { PdfReply, ProtectRequest } from "../../workers/pdfedit";

const info = document.querySelector<HTMLElement>("#pdf-file")!;
const form = document.querySelector<HTMLFormElement>("#protect-form")!;
const password = document.querySelector<HTMLInputElement>("#protect-password")!;
const confirm = document.querySelector<HTMLInputElement>("#protect-confirm")!;
const show = document.querySelector<HTMLInputElement>("#protect-show")!;
const print = document.querySelector<HTMLInputElement>("#protect-print")!;
const copy = document.querySelector<HTMLInputElement>("#protect-copy")!;
const go = document.querySelector<HTMLButtonElement>("#protect-go")!;
const status = document.querySelector<HTMLElement>("#protect-status")!;
const results = document.querySelector<HTMLElement>("#protect-results")!;

let links: string[] = [];
let active: AbortController | undefined;

function reset() {
  active?.abort();
  active = undefined;
  for (const url of links) URL.revokeObjectURL(url);
  links = [];
  results.hidden = true;
  results.replaceChildren();
}

/** Why the PDF can't be protected yet, or "" when it can. */
function problem() {
  if (!password.value) return "Type a password.";
  if (new TextEncoder().encode(password.value).length > 1024) return "That password is too long.";
  if (!confirm.value) return "Type the password again to check it.";
  if (confirm.value !== password.value) return "The two passwords are not the same.";
  return "";
}

function update() {
  const found = problem();
  status.textContent = confirm.value && found ? found : "";
  go.disabled = !pdf.current || found !== "";
}

async function protect() {
  const chosen = pdf.current;
  if (!chosen || problem()) return;
  reset();
  const controller = new AbortController();
  active = controller;
  const name = editedName(chosen.file.name, "protected");
  const row = resultRow(results, `Protecting ${chosen.file.name}…`, links, controller);
  go.disabled = true;
  try {
    const request: ProtectRequest = { file: chosen.file, password: password.value, print: print.checked, copy: copy.checked };
    const reply = await runTask<PdfReply>(pdfWorker(), "protect", request, { signal: controller.signal });
    row.done(name, reply.blob, reply.pages, reply.milliseconds);
  } catch (error) {
    if (!controller.signal.aborted) row.fail(error);
  } finally {
    if (active === controller) active = undefined;
    update();
  }
}

const pdf = singlePdf("/protect-pdf", info, () => {
  reset();
  update();
});
form.addEventListener("input", (event) => {
  if (event.target === show) return;
  reset();
  update();
});
show.addEventListener("change", () => {
  for (const field of [password, confirm]) field.type = show.checked ? "text" : "password";
});
form.addEventListener("submit", (event) => {
  event.preventDefault();
  void protect();
});
window.addEventListener("pagehide", (event) => {
  if (!event.persisted) {
    reset();
    password.value = "";
    confirm.value = "";
    stopPdfWorker();
  }
});
