import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { maxCopies, maxPeople, maxSheets, photoSheetLayout, photoSizes, type Size } from "../../lib/photo-sheet";
import { facePosition, type Position } from "../shared/crop-frame";
import { faceCropDialog } from "../shared/face-crop-dialog";
import { photoWorker } from "../shared/photo-worker";
import { ownSize, sheetPaper } from "../shared/sheet-paper";
import { sheetPhotos, type SheetPhoto } from "../shared/sheet-photos";
import { sheetOutput } from "../shared/sheet-output";
import type { PersonPhoto, SheetRequest, SheetResult } from "./types";

const settings = document.querySelector<HTMLFieldSetElement>("#sheet-settings")!;
const photoSize = document.querySelector<HTMLSelectElement>("#sheet-photo-size")!;
const ownPhoto = document.querySelector<HTMLElement>("#sheet-own-photo")!;
const gap = document.querySelector<HTMLInputElement>("#sheet-gap")!;
const background = document.querySelector<HTMLSelectElement>("#sheet-background")!;
const lines = document.querySelector<HTMLInputElement>("#sheet-lines")!;
const copiesHelp = document.querySelector<HTMLElement>("#sheet-copies-help")!;
const dialog = document.querySelector<HTMLDialogElement>("#sheet-crop")!;
const result = document.querySelector<HTMLElement>("#sheet-result")!;
const status = document.querySelector<HTMLElement>("#sheet-status")!;
const warning = document.querySelector<HTMLElement>("#sheet-warning")!;
const progress = document.querySelector<HTMLProgressElement>("#sheet-progress")!;
const preview = document.querySelector<HTMLImageElement>("#sheet-preview")!;
const print = document.querySelector<HTMLButtonElement>("#sheet-print-button")!;
const jpg = document.querySelector<HTMLButtonElement>("#sheet-jpg")!;
const pdf = document.querySelector<HTMLButtonElement>("#sheet-pdf")!;
const actionStatus = document.querySelector<HTMLElement>("#sheet-action-status")!;
const worker = photoWorker(() => new Worker(new URL("../../workers/passport-photo-sheet.ts", import.meta.url), { type: "module" }));
const outputView = sheetOutput({ preview, print, jpg, pdf, actionStatus, startWorker: worker.start, filename: "photo-sheet" });

interface Person extends SheetPhoto {
  position: Position;
  zoom: number;
  name: HTMLInputElement;
  date: HTMLInputElement;
}

const paperSettings = sheetPaper("sheet");
const intake = sheetPhotos({
  prefix: "sheet", route: "/passport-photo-sheet", limit: maxPeople,
  limitMessage: "Choose up to 20 people. Remove a photo to add another.",
  startWorker: worker.start, makePhoto: makePerson, changed: refresh, listChanged: labelPeople,
});
const people = intake.photos;
const adjustCrop = faceCropDialog(dialog, selectedPhoto, refresh);
let timer: ReturnType<typeof setTimeout>;
let preparing: AbortController | undefined;

function selectedPhoto(): Size {
  return photoSize.value === "own" ? ownSize(ownPhoto) : photoSizes[photoSize.value as keyof typeof photoSizes];
}

function clearResult() {
  clearTimeout(timer);
  preparing?.abort();
  outputView.clear();
  progress.hidden = warning.hidden = true;
}

function showError(message: string) {
  status.textContent = message;
  result.dataset.state = "error";
}

function plan(): SheetRequest {
  const photo = selectedPhoto();
  const paper = paperSettings.size;
  const spacing = { gap: gap.valueAsNumber, margin: paperSettings.preset === "a4" ? 5 : 3 };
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
  if (intake.loading) {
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
    const output = await runTask<SheetResult>(worker.start(), "render", request, {
      signal, onProgress: (value) => { progress.value = value; },
    });
    if (signal.aborted) return;
    outputView.show(output);
    if (output.unchangedBackdrops.length) {
      warning.textContent = `Could not change the background for ${output.unchangedBackdrops.join(", ")}. Use a photo with a plain backdrop.`;
      warning.hidden = false;
    }
    if (request.counts.includes(0) && people.every(({ copies }) => copies.value === "")) {
      warning.textContent = [warning.hidden ? "" : warning.textContent,
        "Some people did not fit on the first sheet. Enter copies to include them."].filter(Boolean).join(" ");
      warning.hidden = false;
    }
    result.dataset.state = "done";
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

function makePerson(photo: SheetPhoto, row: HTMLLIElement): Person {
  const person: Person = {
    ...photo, position: facePosition, zoom: 1,
    name: row.querySelector("[data-name]")!, date: row.querySelector("[data-date]")!,
  };
  row.querySelector("[data-adjust]")!.addEventListener("click", () => {
    const size = selectedPhoto();
    if (![size.width, size.height].every((side) => Number.isFinite(side) && side > 0)) {
      showError("Enter a photo size greater than zero before adjusting the crop.");
      return;
    }
    adjustCrop(person, `Adjust ${photo.file.name}`);
  });
  return person;
}

settings.addEventListener("input", () => {
  ownPhoto.hidden = photoSize.value !== "own";
  paperSettings.update();
  refresh();
});
window.addEventListener("pagehide", (event) => {
  if (event.persisted) return;
  intake.stop();
  clearResult();
  worker.stop();
});
