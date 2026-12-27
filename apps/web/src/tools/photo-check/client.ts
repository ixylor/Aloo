import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { formByteRange, formPresets } from "../../lib/form-presets";
import { checkPhoto, type PhotoDetails } from "../../lib/photo-check";
import { saveFile, takeFile } from "../../lib/saved-data";
import { listenForImages } from "../shared/image-client";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.querySelector<T>(`#check-${id}`)!;
const form = $<HTMLSelectElement>("form");
const custom = $("custom");
const fields = ["width", "height", "min", "max"].map((id) => $<HTMLInputElement>(id));
const status = $("status");
const result = $("result");
const summary = $("summary");
const list = $("list");
const fix = $<HTMLButtonElement>("fix");
const handoff = $("handoff");
const fixRoute = "/photo-for-forms";
let selection: AbortController | undefined;
let worker: Worker | undefined;
let photo: { file: File; details: PhotoDetails } | undefined;
let handingOff = false;

function render() {
  custom.hidden = form.value !== "custom";
  if (!photo) return;

  const [widthPx, heightPx, minKB, maxKB] = fields.map(({ valueAsNumber }) => valueAsNumber);
  const rule = formPresets.find(({ id }) => id === form.value) ?? { widthPx, heightPx, minKB, maxKB };
  const { minBytes, maxBytes } = formByteRange(minKB, maxKB);
  const valid = custom.hidden || (fields.every(({ validity }) => validity.valid) &&
    Number.isSafeInteger(widthPx) && Number.isSafeInteger(heightPx) &&
    Number.isSafeInteger(minBytes) && Number.isSafeInteger(maxBytes) && minBytes <= maxBytes);
  status.textContent = valid ? photo.file.name : "Enter a width and height in whole pixels and a valid range for the file size.";
  result.hidden = !valid;
  if (!valid) return;

  const checks = checkPhoto(photo.details, rule);
  summary.hidden = !checks.every(({ ok }) => ok);
  list.replaceChildren(...checks.map(({ id, ok, text }) => {
    const item = document.createElement("li");
    const label = document.createElement("strong");
    item.dataset.check = id;
    item.dataset.ok = String(ok);
    label.textContent = ok ? "Matches" : "Needs a change";
    item.append(label, ` — ${text}`);
    return item;
  }));
}

async function add(files: FileList | File[]) {
  const file = files[0];
  if (!file) return;
  selection?.abort();
  worker?.terminate();
  selection = new AbortController();
  const { signal } = selection;
  photo = undefined;
  result.hidden = handoff.hidden = true;
  status.textContent = `Opening ${file.name}…`;
  try {
    const active = new Worker(new URL("../../workers/photo-check.ts", import.meta.url), { type: "module" });
    worker = active;
    try {
      const details = await runTask<PhotoDetails>(active, "inspect", file, { signal });
      if (signal.aborted) return;
      photo = { file, details };
      render();
    } finally {
      active.terminate();
      if (worker === active) worker = undefined;
    }
  } catch (error) {
    if (!signal.aborted) {
      status.textContent = error instanceof Error ? error.message : "This photo could not be opened. Try another photo.";
    }
  }
}

form.addEventListener("change", render);
custom.addEventListener("input", render);
fix.addEventListener("click", async () => {
  if (!photo || handingOff) return;
  handingOff = true;
  fix.disabled = true;
  handoff.hidden = true;
  try {
    await saveFile(fixRoute, photo.file);
    location.assign(fixRoute);
  } catch {
    handoff.textContent = "Could not pass the photo over. Try again, or choose the photo in Photo for forms.";
    handoff.hidden = false;
  } finally {
    handingOff = false;
    fix.disabled = false;
  }
});

listenForImages(add);
takeFile("/photo-check").then((file) => {
  if (file && !selection) return add([file]);
}).catch(() => {
  if (!selection) status.textContent = "Could not open a photo from the homepage. Choose a photo here.";
});
