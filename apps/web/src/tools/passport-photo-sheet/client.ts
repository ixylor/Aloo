import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { maxCopies, maxPeople, maxSheets, photoSheetLayout, photoSizes, type Size } from "../../lib/photo-sheet";
import { facePosition, type Position } from "../shared/crop-frame";
import { faceCropDialog } from "../shared/face-crop-dialog";
import { photoWorker } from "../shared/photo-worker";
import { photoPersonFinder } from "../shared/photo-person-finder";
import { ownSize, sheetPaper } from "../shared/sheet-paper";
import { sheetPhotos, type SheetPhoto } from "../shared/sheet-photos";
import { sheetOutput } from "../shared/sheet-output";
import type { PersonFailure, PersonPhoto, PersonProgress, PersonSource, SheetRequest, SheetResult } from "./types";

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
const finder = photoPersonFinder(worker.start);

interface Person extends SheetPhoto {
  id: number;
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
let finding: AbortController | undefined;
let allowedToFind = false;
let nextId = 0;
let pending: PersonSource[] = [];
const findErrors = new Map<number, string>();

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
  const photos: PersonPhoto[] = people.map(({ id, file, position, zoom, name, date }) => ({
    id, file, position, zoom, name: name.value, date: date.value,
  }));
  return { people: photos, counts, photo, paper, ...spacing, cuttingLines: lines.checked,
    background: background.value as SheetRequest["background"] };
}

function refresh() {
  clearResult();
  if (!people.length || background.value === "keep") finder.hide();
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
    if (output.backgroundErrors.length) {
      warning.textContent = `Could not change the background for ${output.backgroundErrors.join(", ")}. Those photos keep their original backgrounds.`;
      warning.hidden = false;
    }
    if (request.counts.includes(0) && people.every(({ copies }) => copies.value === "")) {
      warning.textContent = [warning.hidden ? "" : warning.textContent,
        "Some people did not fit on the first sheet. Enter copies to include them."].filter(Boolean).join(" ");
      warning.hidden = false;
    }
    result.dataset.state = "done";
    showBackground(output.needsPerson);
  } catch (error) {
    if (!signal.aborted) showError((error as Error).message);
  } finally {
    if (!signal.aborted) progress.hidden = true;
  }
}

function showBackground(ids: number[]) {
  pending = people.filter(({ id }) => ids.includes(id)).map(({ id, file }) => ({ id, file }));
  if (!pending.length || background.value === "keep") {
    finder.hide();
    return;
  }
  if (finding) {
    finder.resume();
    return;
  }
  const newPhotos = pending.filter(({ id }) => !findErrors.has(id));
  if (allowedToFind && newPhotos.length) {
    void findPeople(newPhotos);
    return;
  }
  const failures = pending.flatMap(({ id, file }) => {
    const reason = findErrors.get(id);
    return reason ? [`${file.name} — ${reason}`] : [];
  });
  finder.show(failures.length
    ? `${failures.join(" ")} These photos keep their original backgrounds.`
    : "The background is not plain.", true);
}

async function findPeople(photos: PersonSource[]) {
  if (finding || !photos.length || background.value === "keep") return;
  const controller = new AbortController();
  finding = controller;
  allowedToFind = true;
  const { signal } = controller;
  finder.working("The background is not plain. Finding each person…");
  try {
    const failures = await runTask<PersonFailure[]>(worker.start(), "findPeople", photos, {
      signal,
      onProgress: finder.update,
      onEvent: (value) => {
        const { name, current, total } = value as PersonProgress;
        if (background.value !== "keep" && people.length) {
          finder.working(`The background is not plain. Finding the person in ${name} (${current} of ${total})…`);
        }
      },
    });
    if (signal.aborted) return;
    for (const { id } of photos) findErrors.delete(id);
    for (const { id, reason } of failures) if (people.some((person) => person.id === id)) findErrors.set(id, reason);
  } catch {
    if (signal.aborted) return;
    for (const { id } of photos) if (people.some((person) => person.id === id)) {
      findErrors.set(id, "Could not find the person. Try again.");
    }
  } finally {
    if (!signal.aborted) {
      finding = undefined;
      if (background.value !== "keep") refresh();
    }
  }
}

finder.button.addEventListener("click", () => void findPeople(pending));

function labelPeople() {
  const ids = people.map(({ id }) => id);
  void runTask(worker.start(), "keepPeople", ids).catch(() => {});
  for (const id of findErrors.keys()) if (!ids.includes(id)) findErrors.delete(id);
  for (const { file, name, date } of people) {
    const suffix = people.length > 1 ? ` for ${file.name}` : "";
    name.setAttribute("aria-label", `Name on photo${suffix}`);
    date.setAttribute("aria-label", `Date on photo${suffix}`);
  }
}

function makePerson(photo: SheetPhoto, row: HTMLLIElement): Person {
  const person: Person = {
    ...photo, id: ++nextId, position: facePosition, zoom: 1,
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
  finding?.abort();
  clearResult();
  worker.stop();
});
