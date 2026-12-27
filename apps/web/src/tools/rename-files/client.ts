import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { newNames, type RenameRules } from "../../lib/many-files";
import type { ZipReply, ZipRequest } from "../../workers/archive";
import { manyFilesPicker } from "../shared/many-files-picker";

const maxFiles = 1000;
const previewLimit = 200;
const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" }).compare;
const options = document.querySelector<HTMLFieldSetElement>("#rename-options")!;
const numberOptions = document.querySelector<HTMLElement>("#number-options")!;
const numberThem = document.querySelector<HTMLInputElement>("#number-them")!;
const preview = document.querySelector<HTMLElement>("#rename-preview")!;
const list = document.querySelector<HTMLUListElement>("#new-names")!;
const more = document.querySelector<HTMLElement>("#more-names")!;
const limit = document.querySelector<HTMLElement>("#rename-limit")!;
const make = document.querySelector<HTMLButtonElement>("#download-renamed")!;
const clear = document.querySelector<HTMLButtonElement>("#clear-renamed")!;
const result = document.querySelector<HTMLElement>("#rename-result")!;
const status = document.querySelector<HTMLElement>("#rename-status")!;
const progress = document.querySelector<HTMLProgressElement>("#rename-progress")!;
const download = document.querySelector<HTMLAnchorElement>("#rename-download")!;

let files: File[] = [];
let inputs: ZipRequest["inputs"] = [];
let active: AbortController | undefined;

function value(id: string) {
  return document.querySelector<HTMLInputElement | HTMLSelectElement>("#" + id)!.value;
}

function wholeNumber(id: string, min: number, max: number, fallback: number) {
  const raw = value(id);
  const number = Number(raw);
  return raw && Number.isFinite(number) ? Math.max(min, Math.min(max, Math.trunc(number))) : fallback;
}

function updatePreview() {
  numberOptions.hidden = !numberThem.checked;
  const sorted = [...files];
  const order = value("order");
  if (order === "name") sorted.sort((a, b) => byName(a.name, b.name));
  if (order === "date") sorted.sort((a, b) => a.lastModified - b.lastModified);
  const rules: RenameRules = {
    find: value("find"), replace: value("replace"),
    prefix: value("prefix"), suffix: value("suffix"),
    letters: value("letters") as RenameRules["letters"],
    spaces: value("spaces") as RenameRules["spaces"],
    number: numberThem.checked ? {
      base: value("base"), start: wholeNumber("start", 0, 999999999, 1), digits: wholeNumber("digits", 1, 10, 3),
    } : undefined,
  };
  const names = newNames(sorted.map((file) => file.name), rules);
  inputs = sorted.map((file, index) => ({ file, path: names[index] }));
  list.replaceChildren(...inputs.slice(0, previewLimit).map(({ file, path }) => {
    const row = document.createElement("li");
    row.textContent = file.name + " → " + path;
    return row;
  }));
  const rest = inputs.length - previewLimit;
  more.hidden = rest <= 0;
  more.textContent = rest > 0 ? "And " + rest + " more in the ZIP." : "";
  preview.hidden = !inputs.length;
  clear.hidden = !inputs.length;
  make.disabled = !inputs.length;
}

function resetResult() {
  active?.abort();
  active = undefined;
  options.disabled = false;
  if (download.hasAttribute("href")) {
    URL.revokeObjectURL(download.href);
    download.removeAttribute("href");
  }
  download.hidden = true;
  result.hidden = true;
  delete result.dataset.state;
}

async function makeZip() {
  resetResult();
  const controller = new AbortController();
  active = controller;
  make.disabled = options.disabled = true;
  result.hidden = progress.hidden = false;
  progress.value = 0;
  status.textContent = "Making renamed-files.zip…";
  let worker: Worker | undefined;
  try {
    worker = new Worker(new URL("../../workers/archive.ts", import.meta.url), { type: "module" });
    const reply = await runTask<ZipReply>(worker, "zip", { inputs, mode: "store" } satisfies ZipRequest, {
      signal: controller.signal,
      onProgress(value) { progress.value = value; },
    });
    controller.signal.throwIfAborted();
    download.href = URL.createObjectURL(reply.blob);
    download.hidden = false;
    status.textContent = "Your ZIP is ready.";
    result.dataset.state = "done";
    download.click();
  } catch {
    if (controller.signal.aborted) return;
    status.textContent = "Could not make the ZIP. Try again with fewer files.";
    result.dataset.state = "error";
  } finally {
    worker?.terminate();
    if (active === controller) {
      active = undefined;
      options.disabled = false;
      make.disabled = !inputs.length;
      progress.hidden = true;
    }
  }
}

const resetPicker = manyFilesPicker((picked) => {
  const room = maxFiles - files.length;
  limit.textContent = picked.length > room ? "Only the first 1,000 files were added." : "";
  if (!room) return;
  resetResult();
  files.push(...picked.slice(0, room).map(({ file }) => file));
  updatePreview();
}, maxFiles + 1);

options.addEventListener("input", () => {
  resetResult();
  updatePreview();
});
clear.addEventListener("click", () => {
  resetPicker();
  resetResult();
  files = [];
  limit.textContent = "";
  updatePreview();
});
make.addEventListener("click", () => void makeZip());
window.addEventListener("pagehide", (event) => {
  if (!event.persisted) resetResult();
});
