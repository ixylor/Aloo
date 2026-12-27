import { listenForPhotoSlot, photoSlotPrompt } from "../shared/photo-slot";
import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { cardSheets, maxCardCopies, maxCards, type CardLayout, type Side } from "../../lib/card-sheet";
import { checkPaperPixels, maxSheets, papers, type Size } from "../../lib/print-sheet";
import { wholePhoto } from "../../lib/warp";
import { cornerDialog, turnCorners } from "../shared/corner-dialog";
import { photoWorker } from "../shared/photo-worker";
import { sheetOutput } from "../shared/sheet-output";
import type { SheetOutput } from "../shared/sheet-types";
import type { CardJob, CardPhoto, CardRequest } from "./types";

const list = document.querySelector<HTMLElement>("#card-list")!;
const template = document.querySelector<HTMLTemplateElement>("#card-template")!;
const add = document.querySelector<HTMLButtonElement>("#card-add")!;
const settings = document.querySelector<HTMLElement>("#card-settings")!;
const paperSize = document.querySelector<HTMLSelectElement>("#card-paper")!;
const ownPaper = document.querySelector<HTMLElement>("#card-own-paper")!;
const [paperWidth, paperHeight] = ownPaper.querySelectorAll("input");
const layout = document.querySelector<HTMLSelectElement>("#card-layout")!;
const flipHelp = document.querySelector<HTMLElement>("#card-flip-help")!;
const blackAndWhite = document.querySelector<HTMLInputElement>("#card-bw")!;
const brighten = document.querySelector<HTMLInputElement>("#card-brighten")!;
const cuttingLines = document.querySelector<HTMLInputElement>("#card-lines")!;
const result = document.querySelector<HTMLElement>("#card-result")!;
const status = document.querySelector<HTMLElement>("#card-status")!;
const progress = document.querySelector<HTMLProgressElement>("#card-progress")!;
const dialog = cornerDialog("card");

const worker = photoWorker(() => new Worker(new URL("../../workers/id-card-print.ts", import.meta.url), { type: "module" }));
const output = sheetOutput({
  preview: document.querySelector<HTMLImageElement>("#card-preview")!,
  print: document.querySelector<HTMLButtonElement>("#card-print")!,
  jpg: document.querySelector<HTMLButtonElement>("#card-jpg")!,
  pdf: document.querySelector<HTMLButtonElement>("#card-pdf")!,
  actionStatus: document.querySelector<HTMLElement>("#card-action-status")!,
  startWorker: worker.start,
  filename: "id-cards",
});

interface Photo extends CardPhoto, Size { url: string }
interface Slot {
  element: HTMLElement;
  photo?: Photo;
  opening?: AbortController;
}
interface Card {
  row: HTMLFieldSetElement;
  copies: HTMLInputElement;
  front: Slot;
  back: Slot;
}

const cards: Card[] = [];
let timer: ReturnType<typeof setTimeout>;
let preparing: AbortController | undefined;

function clearResult() {
  clearTimeout(timer);
  preparing?.abort();
  output.clear();
  progress.hidden = true;
}

function showError(message: string) {
  status.textContent = message;
  result.dataset.state = "error";
}

function plan(jobs: CardJob[]): CardRequest {
  const paper = paperSize.value === "own" ? { width: paperWidth.valueAsNumber, height: paperHeight.valueAsNumber }
    : papers[paperSize.value as keyof typeof papers];
  const mode = layout.value as CardLayout;
  const spacing = { gap: 4, margin: 5 };
  const { pages } = cardSheets(jobs.map(({ back, copies }) => ({ back: Boolean(back), copies })), paper, { mode, ...spacing });
  checkPaperPixels(paper);
  if (!pages.length) throw new Error("The cards do not fit on this paper. Choose a larger paper size.");
  if (pages.length > maxSheets) throw new Error("These copies need more than 20 pages. Enter fewer copies.");
  const copies = jobs.reduce((total, job) => total + job.copies, 0);
  const count = pages.length;
  const unit = mode === "twoSided" ? "page" : "sheet";
  status.textContent = `${copies} ${copies === 1 ? "card" : "cards"} on ${count} ${unit}${count === 1 ? "" : "s"}`;
  return { cards: jobs, paper, mode, ...spacing, blackAndWhite: blackAndWhite.checked, brighten: brighten.checked,
    cuttingLines: cuttingLines.checked };
}

function photoRequest({ file, turns, corners }: Photo): CardPhoto {
  return { file, turns, corners };
}

function refresh() {
  clearResult();
  delete result.dataset.state;
  result.hidden = true;
  for (const { row, front, back } of cards) {
    row.querySelector<HTMLElement>("[data-needs-front]")!.hidden = !back.photo || Boolean(front.photo || front.opening);
  }
  if (cards.some(({ front, back }) => front.opening || back.opening)) return;
  const jobs: CardJob[] = [];
  try {
    for (const { front, back, copies } of cards) {
      if (!front.photo) continue;
      result.hidden = false;
      if (!copies.validity.valid) throw new Error(`Enter a whole number from 1 to ${maxCardCopies} for each card's copies.`);
      jobs.push({ front: photoRequest(front.photo), back: back.photo && photoRequest(back.photo), copies: copies.valueAsNumber });
    }
    if (!jobs.length) return;
    const request = plan(jobs);
    timer = setTimeout(() => void prepare(request), 120);
  } catch (error) {
    showError((error as Error).message);
  }
}

async function prepare(request: CardRequest) {
  preparing = new AbortController();
  const { signal } = preparing;
  progress.value = 0;
  progress.hidden = false;
  try {
    const sheets = await runTask<SheetOutput>(worker.start(), "render", request, {
      signal, onProgress: (value) => { progress.value = value; },
    });
    if (signal.aborted) return;
    output.show(sheets);
    result.dataset.state = "done";
  } catch (error) {
    if (!signal.aborted) showError((error as Error).message);
  } finally {
    if (!signal.aborted) progress.hidden = true;
  }
}

async function open(slot: Slot, file: File) {
  slot.opening?.abort();
  const opening = new AbortController();
  const { signal } = opening;
  slot.opening = opening;
  const message = slot.element.querySelector<HTMLElement>("[data-file-status]")!;
  const errorLine = slot.element.querySelector<HTMLElement>("[data-file-error]")!;
  const edit = slot.element.querySelector<HTMLElement>("[data-edit]")!;
  message.textContent = `Opening ${file.name}…`;
  message.hidden = false;
  errorLine.hidden = edit.hidden = true;
  errorLine.textContent = "";
  refresh();
  try {
    const { width, height, blob } = await runTask<Size & { blob: Blob }>(worker.start(), "preview", file, { signal });
    if (signal.aborted) return;
    if (slot.photo) URL.revokeObjectURL(slot.photo.url);
    slot.photo = { file, width, height, url: URL.createObjectURL(blob), turns: 0, corners: wholePhoto(width, height) };
    message.textContent = file.name;
  } catch (error) {
    if (signal.aborted) return;
    errorLine.textContent = `${file.name}: ${(error as Error).message}`;
    errorLine.hidden = false;
    message.textContent = slot.photo?.file.name ?? "";
  } finally {
    if (!signal.aborted) {
      slot.opening = undefined;
      message.hidden = edit.hidden = !slot.photo;
      photoSlotPrompt(slot.element, Boolean(slot.photo));
      refresh();
    }
  }
}

function wireSlot(row: HTMLElement, side: Side): Slot {
  const element = row.querySelector<HTMLElement>(`[data-side=${side}]`)!;
  const slot: Slot = { element };
  listenForPhotoSlot(element, (file) => void open(slot, file), (file) => {
    if (!slot.photo && !slot.opening) void open(slot, file);
  });
  element.querySelector("[data-turn]")!.addEventListener("click", () => { if (slot.photo) { turnCorners(slot.photo); refresh(); } });
  element.querySelector("[data-adjust]")!.addEventListener("click", () => {
    const { photo } = slot;
    if (!photo) return;
    dialog.open(photo, side === "front" ? "Adjust front" : "Adjust back",
      side === "front" ? "Front photo" : "Back photo", (corners) => {
        photo.corners = corners;
        refresh();
      });
  });
  return slot;
}

function release(slot: Slot) {
  slot.opening?.abort();
  if (slot.photo) URL.revokeObjectURL(slot.photo.url);
}

function labelCards() {
  for (const [index, { row }] of cards.entries()) {
    row.querySelector("legend")!.textContent = `Card ${index + 1}`;
    row.querySelector("[data-remove]")!.textContent = `Remove card ${index + 1}`;
  }
  add.disabled = cards.length >= maxCards;
}

function addCard(focus = false) {
  if (cards.length >= maxCards) return;
  const row = (template.content.firstElementChild as HTMLFieldSetElement).cloneNode(true) as HTMLFieldSetElement;
  const card = { row, copies: row.querySelector<HTMLInputElement>("[data-copies]")!,
    front: wireSlot(row, "front"), back: wireSlot(row, "back") };
  row.querySelector("[data-remove]")!.addEventListener("click", () => {
    cards.splice(cards.indexOf(card), 1);
    release(card.front);
    release(card.back);
    row.remove();
    if (!cards.length) addCard(true);
    else add.focus();
    labelCards();
    refresh();
  });
  cards.push(card);
  list.append(row);
  labelCards();
  if (focus) card.front.element.querySelector("input")!.focus();
}

add.addEventListener("click", () => addCard(true));
addCard();
list.addEventListener("input", (event) => {
  if (event.target instanceof HTMLInputElement && event.target.matches("[data-copies]")) refresh();
});
settings.addEventListener("input", () => {
  ownPaper.hidden = paperSize.value !== "own";
  flipHelp.hidden = layout.value !== "twoSided";
  refresh();
});
document.addEventListener("paste", (event) => {
  if (dialog.isOpen) return;
  const file = Array.from(event.clipboardData?.files ?? []).find(({ type }) => type.startsWith("image/"));
  if (!file) return;
  const slots = cards.flatMap(({ front, back }) => [front, back]);
  const focused = slots.find(({ element }) => element.contains(document.activeElement));
  const slot = focused ?? slots.find(({ photo, opening }) => !photo && !opening);
  if (slot && !slot.photo && !slot.opening) {
    event.preventDefault();
    void open(slot, file);
  }
});
window.addEventListener("pagehide", (event) => {
  if (event.persisted) return;
  clearResult();
  for (const { front, back } of cards) {
    release(front);
    release(back);
  }
  worker.stop();
});
