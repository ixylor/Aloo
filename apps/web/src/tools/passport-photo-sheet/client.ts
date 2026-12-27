import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { maxCopies, maxPeople, maxSheets, papers, photoSheetLayout, photoSizes, type Size } from "../../lib/photo-sheet";
import { takeFile } from "../../lib/saved-data";
import { save } from "../../lib/save";
import { cropRect, drawCropFrame, facePosition, listenForCropFrame, type Position } from "../shared/crop-frame";
import { listenForImages } from "../shared/image-client";
import type { PersonPhoto, SheetExport, SheetRequest, SheetResult } from "./types";

const settings = document.querySelector<HTMLFieldSetElement>("#sheet-settings")!;
const photoSize = document.querySelector<HTMLSelectElement>("#sheet-photo-size")!;
const paperSize = document.querySelector<HTMLSelectElement>("#sheet-paper")!;
const ownPhoto = document.querySelector<HTMLElement>("#sheet-own-photo")!;
const ownPaper = document.querySelector<HTMLElement>("#sheet-own-paper")!;
const gap = document.querySelector<HTMLInputElement>("#sheet-gap")!;
const background = document.querySelector<HTMLSelectElement>("#sheet-background")!;
const lines = document.querySelector<HTMLInputElement>("#sheet-lines")!;
const opening = document.querySelector<HTMLElement>("#sheet-opening")!;
const errors = document.querySelector<HTMLElement>("#sheet-file-errors")!;
const copiesHelp = document.querySelector<HTMLElement>("#sheet-copies-help")!;
const list = document.querySelector<HTMLUListElement>("#sheet-people")!;
const template = document.querySelector<HTMLTemplateElement>("#sheet-person")!;
const dialog = document.querySelector<HTMLDialogElement>("#sheet-crop")!;
const cropTitle = document.querySelector<HTMLElement>("#sheet-crop-title")!;
const cropImage = dialog.querySelector("img")!;
const frame = document.querySelector<HTMLButtonElement>("#crop-frame")!;
const zoom = document.querySelector<HTMLInputElement>("#sheet-zoom")!;
const result = document.querySelector<HTMLElement>("#sheet-result")!;
const status = document.querySelector<HTMLElement>("#sheet-status")!;
const warning = document.querySelector<HTMLElement>("#sheet-warning")!;
const progress = document.querySelector<HTMLProgressElement>("#sheet-progress")!;
const preview = document.querySelector<HTMLImageElement>("#sheet-preview")!;
const print = document.querySelector<HTMLButtonElement>("#sheet-print-button")!;
const jpg = document.querySelector<HTMLButtonElement>("#sheet-jpg")!;
const pdf = document.querySelector<HTMLButtonElement>("#sheet-pdf")!;
const actionStatus = document.querySelector<HTMLElement>("#sheet-action-status")!;
const printPages = document.querySelector<HTMLElement>("#sheet-print")!;
// The page's security policy blocks added <style> elements; a constructed style sheet is allowed.
const pageRule = new CSSStyleSheet();
document.adoptedStyleSheets.push(pageRule);

interface Person {
  file: File;
  size: Size;
  url: string;
  position: Position;
  zoom: number;
  copies: HTMLInputElement;
  name: HTMLInputElement;
  date: HTMLInputElement;
}

const people: Person[] = [];
const queue: File[] = [];
const lifetime = new AbortController();
let worker: Worker | undefined;
let loading = false;
let pickedFiles = false;
let adjusting: Person | undefined;
let timer: ReturnType<typeof setTimeout>;
let preparing: AbortController | undefined;
let action: AbortController | undefined;
let current: SheetResult | undefined;
let urls: string[] = [];

function startWorker() {
  if (!worker) {
    const port = new Worker(new URL("../../workers/passport-photo-sheet.ts", import.meta.url), { type: "module" });
    const reset = () => {
      port.terminate();
      if (worker === port) worker = undefined;
    };
    port.addEventListener("error", reset, { once: true });
    port.addEventListener("messageerror", reset, { once: true });
    worker = port;
  }
  return worker;
}

function ownSize(group: HTMLElement): Size {
  const [width, height] = group.querySelectorAll<HTMLInputElement>("input");
  return { width: width.valueAsNumber, height: height.valueAsNumber };
}

function selectedPhoto(): Size {
  return photoSize.value === "own" ? ownSize(ownPhoto) : photoSizes[photoSize.value as keyof typeof photoSizes];
}

function lockActions(disabled: boolean) {
  print.disabled = jpg.disabled = pdf.disabled = disabled;
}

function clearResult() {
  clearTimeout(timer);
  preparing?.abort();
  action?.abort();
  current = undefined;
  lockActions(true);
  preview.hidden = progress.hidden = warning.hidden = actionStatus.hidden = true;
  preview.removeAttribute("src");
  printPages.replaceChildren();
  pageRule.replaceSync("");
  for (const url of urls) URL.revokeObjectURL(url);
  urls = [];
}

function showError(message: string) {
  status.textContent = message;
  result.dataset.state = "error";
}

function plan(): SheetRequest {
  const photo = selectedPhoto();
  const paper = paperSize.value === "own" ? ownSize(ownPaper) : papers[paperSize.value as keyof typeof papers];
  const spacing = { gap: gap.valueAsNumber, margin: paperSize.value === "a4" ? 5 : 3 };
  const { capacity } = photoSheetLayout(paper, photo, spacing, 0);
  if (!capacity) throw new Error("This photo size does not fit on this paper.");
  const manual = people.some(({ copies }) => copies.value !== "" || copies.validity.badInput);
  const each = Math.floor(capacity / people.length);
  const remainder = capacity % people.length;
  const counts = people.map(({ copies }, index) => {
    const fallback = manual ? 1 : Math.min(maxCopies, each + (index < remainder ? 1 : 0));
    copies.placeholder = String(fallback);
    if (!copies.validity.valid) throw new Error("Enter a whole number from 0 to 200 for each person's copies.");
    return copies.value === "" ? fallback : copies.valueAsNumber;
  });
  const total = counts.reduce((sum, count) => sum + count, 0);
  const sheets = Math.ceil(total / capacity);
  if (!total) throw new Error("Enter at least one copy.");
  if (sheets > maxSheets) throw new Error("These copies need more than 20 sheets. Enter fewer copies.");
  status.textContent = `${total} ${total === 1 ? "photo" : "photos"} on ${sheets} ${sheets === 1 ? "sheet" : "sheets"}`;
  const photos: PersonPhoto[] = people.map(({ file, position, zoom, name, date }) => ({
    file, position, zoom, name: name.value, date: date.value,
  }));
  return { people: photos, counts, photo, paper, ...spacing, cuttingLines: lines.checked,
    background: background.value as SheetRequest["background"] };
}

function refresh() {
  clearResult();
  copiesHelp.hidden = result.hidden = !people.length;
  if (!people.length) return;
  delete result.dataset.state;
  if (loading) {
    status.textContent = "";
    return;
  }
  try {
    const request = plan();
    timer = setTimeout(() => void prepare(request), 160);
  } catch (error) {
    showError((error as Error).message);
  }
}

async function prepare(request: SheetRequest) {
  const controller = new AbortController();
  preparing = controller;
  const { signal } = controller;
  progress.value = 0;
  progress.hidden = false;
  try {
    const output = await runTask<SheetResult>(startWorker(), "render", request, {
      signal, onProgress: (value) => { progress.value = value; },
    });
    if (signal.aborted) return;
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
    if (output.unchangedBackdrops.length) {
      warning.textContent = `Could not change the background for ${output.unchangedBackdrops.join(", ")}. Use a photo with a plain backdrop.`;
      warning.hidden = false;
    }
    if (request.counts.includes(0) && people.every(({ copies }) => copies.value === "")) {
      warning.textContent = [warning.hidden ? "" : warning.textContent,
        "Some people did not fit on the first sheet. Enter copies to include them."].filter(Boolean).join(" ");
      warning.hidden = false;
    }
    current = output;
    result.dataset.state = "done";
    lockActions(false);
  } catch (error) {
    if (!signal.aborted) showError((error as Error).message);
  } finally {
    if (!signal.aborted) progress.hidden = true;
  }
}

function labelPeople() {
  for (const { file, name, date } of people) {
    const suffix = people.length > 1 ? ` for ${file.name}` : "";
    name.setAttribute("aria-label", `Name on photo${suffix}`);
    date.setAttribute("aria-label", `Date on photo${suffix}`);
  }
}

function addPerson(file: File, image: Size & { blob: Blob }) {
  const row = (template.content.firstElementChild as HTMLLIElement).cloneNode(true) as HTMLLIElement;
  const url = URL.createObjectURL(image.blob);
  const person: Person = {
    file, size: { width: image.width, height: image.height }, url, position: facePosition, zoom: 1,
    copies: row.querySelector("[data-count]")!, name: row.querySelector("[data-name]")!, date: row.querySelector("[data-date]")!,
  };
  row.querySelector("img")!.src = url;
  row.querySelector("[data-copies]")!.textContent = `Copies of ${file.name}`;
  const remove = row.querySelector<HTMLButtonElement>("[data-remove]")!;
  remove.setAttribute("aria-label", `Remove ${file.name}`);
  remove.addEventListener("click", () => {
    people.splice(people.indexOf(person), 1);
    row.remove();
    URL.revokeObjectURL(url);
    labelPeople();
    refresh();
  });
  row.querySelector("[data-adjust]")!.addEventListener("click", () => {
    const size = selectedPhoto();
    if (![size.width, size.height].every((side) => Number.isFinite(side) && side > 0)) {
      showError("Enter a photo size greater than zero before adjusting the crop.");
      return;
    }
    adjusting = person;
    cropTitle.textContent = `Adjust ${file.name}`;
    cropImage.src = url;
    zoom.value = String(person.zoom);
    updateFrame();
    dialog.showModal();
  });
  people.push(person);
  list.append(row);
  labelPeople();
}

function fileError(message: string) {
  errors.textContent = [errors.textContent, message].filter(Boolean).join("\n");
  errors.hidden = false;
}

async function add(files: FileList | File[]) {
  pickedFiles = true;
  if (!loading) {
    errors.textContent = "";
    errors.hidden = true;
  }
  const room = maxPeople - people.length - queue.length - Number(loading);
  if (files.length > room) fileError("Choose up to 20 people. Remove a photo to add another.");
  queue.push(...Array.from(files).slice(0, Math.max(0, room)));
  if (loading || !queue.length) return;
  loading = true;
  refresh();
  const { signal } = lifetime;
  while (queue.length && !signal.aborted) {
    const file = queue.shift()!;
    opening.textContent = `Opening ${file.name}…`;
    try {
      const image = await runTask<Size & { blob: Blob }>(startWorker(), "preview", file, { signal });
      if (!signal.aborted) addPerson(file, image);
    } catch (error) {
      if (!signal.aborted) fileError(`${file.name}: ${(error as Error).message}`);
    }
  }
  loading = false;
  opening.textContent = "";
  if (!signal.aborted) refresh();
}

function photoCrop(person: Person) {
  return cropRect(person.size.width, person.size.height, selectedPhoto(), person.position, person.zoom);
}

function updateFrame() {
  if (adjusting) drawCropFrame(frame, photoCrop(adjusting), adjusting.size);
}

function move(person: Person, x: number, y: number) {
  const clamp = (value: number) => Math.max(0, Math.min(1, value));
  const position = { x: clamp(x), y: clamp(y) };
  if (position.x === person.position.x && position.y === person.position.y) return;
  person.position = position;
  updateFrame();
  refresh();
}

listenForCropFrame(frame, () => {
  const person = adjusting;
  if (!person) return;
  const box = photoCrop(person);
  const travelX = cropImage.clientWidth * (1 - box.width / person.size.width);
  const travelY = cropImage.clientHeight * (1 - box.height / person.size.height);
  const start = person.position;
  return (dx, dy) => {
    if (adjusting === person) move(person, start.x + (travelX > 0.01 ? dx / travelX : 0),
      start.y + (travelY > 0.01 ? dy / travelY : 0));
  };
}, () => {}, (dx, dy, shift) => {
  if (!adjusting) return;
  const box = photoCrop(adjusting);
  const step = shift ? 0.1 : 0.02;
  move(adjusting, adjusting.position.x + (box.width < adjusting.size.width ? dx * step : 0),
    adjusting.position.y + (box.height < adjusting.size.height ? dy * step : 0));
});
zoom.addEventListener("input", () => {
  if (!adjusting) return;
  adjusting.zoom = zoom.valueAsNumber;
  updateFrame();
  refresh();
});
document.querySelector("#sheet-crop-done")!.addEventListener("click", () => dialog.close());
dialog.addEventListener("close", () => {
  adjusting = undefined;
  cropImage.removeAttribute("src");
});

function actionMessage(message: string) {
  actionStatus.textContent = message;
  actionStatus.hidden = !message;
}

async function useSheets(use: (output: SheetResult, signal: AbortSignal) => void | Promise<void>) {
  if (!current) return;
  action?.abort();
  const controller = new AbortController();
  action = controller;
  const { signal } = controller;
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

print.addEventListener("click", () => void useSheets(async (_, signal) => {
  const images = printPages.querySelectorAll("img");
  await Promise.all(Array.from(images, (image) => image.decode()));
  if (!signal.aborted) window.print();
}));

async function download(output: SheetResult, format: SheetExport["format"], signal: AbortSignal) {
  actionMessage(format === "pdf" ? "Preparing PDF…" : "Packing JPGs…");
  const request: SheetExport = { paper: output.paper, sheets: output.sheets, format };
  const blob = await runTask<Blob>(startWorker(), "export", request, { signal });
  if (!signal.aborted) {
    save(blob, `photo-sheet.${format}`);
    actionMessage("");
  }
}

jpg.addEventListener("click", () => void useSheets((output, signal) => {
  if (output.sheets.length === 1) save(output.sheets[0], "photo-sheet.jpg");
  else return download(output, "zip", signal);
}));
pdf.addEventListener("click", () => void useSheets((output, signal) => download(output, "pdf", signal)));
settings.addEventListener("input", () => {
  ownPhoto.hidden = photoSize.value !== "own";
  ownPaper.hidden = paperSize.value !== "own";
  refresh();
});
list.addEventListener("input", refresh);
listenForImages(add);
takeFile("/passport-photo-sheet").then((incoming) => {
  if (incoming && !pickedFiles && !lifetime.signal.aborted) void add([incoming]);
}).catch(() => {
  if (!pickedFiles) fileError("Could not check for a photo from the homepage. You can add it here.");
});

window.addEventListener("pagehide", (event) => {
  if (event.persisted) return;
  lifetime.abort();
  clearResult();
  worker?.terminate();
  for (const { url } of people) URL.revokeObjectURL(url);
});
