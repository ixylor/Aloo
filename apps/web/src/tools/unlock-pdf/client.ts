import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { editedName } from "../../lib/pdf-pages";
import { pdfWorker, resultRow, stopPdfWorker } from "../shared/pdf-client";
import { nameAndSize, onePdf } from "../shared/single-pdf";
import type { FileRequest, LockReply, PdfReply, UnlockRequest } from "../../workers/pdfedit";

const info = document.querySelector<HTMLElement>("#pdf-file")!;
const form = document.querySelector<HTMLFormElement>("#unlock-form")!;
const ask = document.querySelector<HTMLElement>("#unlock-ask")!;
const password = document.querySelector<HTMLInputElement>("#unlock-password")!;
const show = document.querySelector<HTMLInputElement>("#unlock-show")!;
const go = document.querySelector<HTMLButtonElement>("#unlock-go")!;
const status = document.querySelector<HTMLElement>("#unlock-status")!;
const results = document.querySelector<HTMLElement>("#unlock-results")!;

let links: string[] = [];
let active: AbortController | undefined;

const notes = {
  password: "needs a password to open",
  limits: "opens without a password, but printing or copying is limited",
  none: "has no password",
};

function reset() {
  active?.abort();
  active = undefined;
  for (const url of links) URL.revokeObjectURL(url);
  links = [];
  results.hidden = true;
  results.replaceChildren();
  status.textContent = "";
}

const pdf = onePdf("/unlock-pdf", info, {
  reading: "checking…",
  check: async (file) => (await runTask<LockReply>(pdfWorker(), "lockState", { file } satisfies FileRequest)).state,
  show: (file, state) => nameAndSize(file, notes[state]),
  onChange(chosen) {
    reset();
    password.value = "";
    form.hidden = !chosen || chosen.found === "none";
    ask.hidden = chosen?.found !== "password";
    go.textContent = chosen?.found === "limits" ? "Remove limits" : "Open";
    if (chosen?.found === "none") status.textContent = "This PDF already opens without a password. There is nothing to unlock.";
    if (chosen?.found === "password") password.focus();
  },
});

async function unlock() {
  const chosen = pdf.current;
  if (!chosen || chosen.found === "none") return;
  const needsPassword = chosen.found === "password";
  if (needsPassword && !password.value) {
    status.textContent = "Type the password of this PDF.";
    password.focus();
    return;
  }
  reset();
  const controller = new AbortController();
  active = controller;
  const name = editedName(chosen.file.name, "unlocked");
  const row = resultRow(results, `Opening ${chosen.file.name}…`, links, controller);
  go.disabled = true;
  try {
    const request: UnlockRequest = { file: chosen.file, password: needsPassword ? password.value : "" };
    const reply = await runTask<PdfReply>(pdfWorker(), "unlock", request, { signal: controller.signal });
    row.done(name, reply.blob, reply.pages, reply.milliseconds);
    password.value = "";
  } catch (error) {
    if (controller.signal.aborted) return;
    row.fail(error);
    if (needsPassword) password.select();
  } finally {
    if (active === controller) active = undefined;
    go.disabled = false;
  }
}

show.addEventListener("change", () => { password.type = show.checked ? "text" : "password"; });
password.addEventListener("input", () => {
  status.textContent = "";
  if (!active && results.querySelector("[data-state=error]")) reset();
});
form.addEventListener("submit", (event) => {
  event.preventDefault();
  void unlock();
});
window.addEventListener("pagehide", (event) => {
  if (!event.persisted) {
    reset();
    password.value = "";
    stopPdfWorker();
  }
});
