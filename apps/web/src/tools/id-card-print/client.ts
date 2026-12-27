import { takeFile } from "../../lib/saved-data";
import { listenForPhotoSlot } from "../shared/photo-slot";
import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { cardSheets, maxCardCopies, maxCards, type CardLayout, type Side } from "../../lib/card-sheet";
import { checkPaperPixels, maxSheets, papers, type Size } from "../../lib/print-sheet";
import { wholePhoto } from "../../lib/warp";
import { cornerDialog, turnCorners } from "../shared/corner-dialog";
import { photoWorker } from "../shared/photo-worker";
import { sheetOutput } from "../shared/sheet-output";
import type { SheetOutput } from "../shared/sheet-types";
import { drawCardPdf, isCardPdf, stopCardPdfWorker } from "./pdf";
import type { CardJob, CardPhoto, CardRequest, PdfPagePreview, PdfPagePreviewRequest, PhotoPreview } from "./types";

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

interface Photo extends CardPhoto, PhotoPreview { name: string; url: string }
interface Slot {
  side: Side;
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
const pendingAdjustments = new Map<Slot, Photo>();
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

function photoRequest({ file, turns, corners, pdfPage }: Photo): CardPhoto {
  return { file, turns, corners, pdfPage };
}

function refresh() {
  clearResult();
  delete result.dataset.state;
  result.hidden = true;
  for (const { row, front, back } of cards) {
    row.querySelector<HTMLElement>("[data-needs-front]")!.hidden = !back.photo || Boolean(front.photo || front.opening);
    row.querySelector<HTMLButtonElement>("[data-reuse-page]")!.hidden =
      !front.photo?.pdfPage || Boolean(front.opening || back.photo || back.opening);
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

function setSlotError(slot: Slot, name: string, message: string) {
  const line = slot.element.querySelector<HTMLElement>("[data-file-error]")!;
  line.textContent = message ? `${name}: ${message}` : "";
  line.hidden = !message;
}

function showSlotPhoto(slot: Slot) {
  const { element, photo } = slot;
  const message = element.querySelector<HTMLElement>("[data-file-status]")!;
  message.textContent = photo?.name ?? "";
  message.hidden = element.querySelector<HTMLElement>("[data-edit]")!.hidden = !photo;
  element.querySelector("[data-prompt]")!.textContent = photo
    ? "Choose a different photo or PDF" : "Choose a photo or PDF, or drop it here";
}

function usePreview(slot: Slot, { width, height, blob }: PhotoPreview, file: File, name: string, pdfPage: boolean) {
  const photo: Photo = { width, height, blob, file, name, pdfPage, url: URL.createObjectURL(blob),
    turns: 0, corners: wholePhoto(width, height) };
  if (slot.photo) URL.revokeObjectURL(slot.photo.url);
  slot.photo = photo;
  return photo;
}

function adjust(slot: Slot, photo: Photo) {
  if (dialog.isOpen) {
    pendingAdjustments.set(slot, photo);
    return;
  }
  const front = slot.side === "front";
  dialog.open(photo, front ? "Adjust front" : "Adjust back", front ? "Front photo" : "Back photo", (corners) => {
    if (slot.photo !== photo) return;
    photo.corners = corners;
    refresh();
  }, photo.pdfPage);
}

document.querySelector("#corner-adjust")!.addEventListener("close", () => {
  if (dialog.isOpen) return;
  for (const [slot, photo] of pendingAdjustments) {
    pendingAdjustments.delete(slot);
    if (slot.photo !== photo || slot.opening) continue;
    adjust(slot, photo);
    break;
  }
});

async function open(slot: Slot, file: File) {
  slot.opening?.abort();
  pendingAdjustments.delete(slot);
  const opening = new AbortController();
  const { signal } = opening;
  slot.opening = opening;
  const message = slot.element.querySelector<HTMLElement>("[data-file-status]")!;
  const edit = slot.element.querySelector<HTMLElement>("[data-edit]")!;
  message.textContent = `Opening ${file.name}…`;
  message.hidden = false;
  edit.hidden = true;
  const setError = (error: string) => setSlotError(slot, file.name, error);
  setError("");
  refresh();
  try {
    const pdf = await isCardPdf(file);
    signal.throwIfAborted();
    if (pdf) {
      const bitmap = await drawCardPdf(slot.element, file, signal, setError);
      if (!bitmap) {
        if (!signal.aborted) setError("");
        return;
      }
      try {
        signal.throwIfAborted();
        const name = `${file.name.replace(/\.pdf$/i, "") || "page"}.png`;
        const preview = await runTask<PdfPagePreview>(worker.start(), "previewPdfPage",
          { bitmap, name } satisfies PdfPagePreviewRequest, { signal, transfer: [bitmap] });
        signal.throwIfAborted();
        adjust(slot, usePreview(slot, preview, preview.file, file.name, true));
      } finally {
        bitmap.close();
      }
    } else {
      const preview = await runTask<PhotoPreview>(worker.start(), "preview", file, { signal });
      signal.throwIfAborted();
      usePreview(slot, preview, file, file.name, false);
    }
  } catch (error) {
    if (!signal.aborted) setError((error as Error).message);
  } finally {
    if (!signal.aborted) {
      slot.opening = undefined;
      showSlotPhoto(slot);
      refresh();
    }
  }
}

function wireSlot(row: HTMLElement, side: Side): Slot {
  const element = row.querySelector<HTMLElement>(`[data-side=${side}]`)!;
  const slot: Slot = { side, element };
  listenForPhotoSlot(element, (file) => void open(slot, file));
  element.querySelector("[data-turn]")!.addEventListener("click", () => { if (slot.photo) { turnCorners(slot.photo); refresh(); } });
  element.querySelector("[data-adjust]")!.addEventListener("click", () => {
    const { photo } = slot;
    if (photo) adjust(slot, photo);
  });
  return slot;
}

function release(slot: Slot) {
  slot.opening?.abort();
  pendingAdjustments.delete(slot);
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
  row.querySelector("[data-reuse-page]")!.addEventListener("click", () => {
    const { front, back } = card;
    const photo = front.photo;
    if (!photo?.pdfPage || front.opening || back.photo || back.opening) return;
    const { width, height, blob, file, name } = photo;
    const backPhoto = usePreview(back, { width, height, blob }, file, name, true);
    setSlotError(back, "", "");
    showSlotPhoto(back);
    adjust(back, backPhoto);
    refresh();
  });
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
  const file = event.clipboardData?.files[0];
  if (!file) return;
  const slots = cards.flatMap(({ front, back }) => [front, back]);
  const focused = slots.find(({ element }) => element.contains(document.activeElement));
  const slot = focused ?? slots.find(({ photo, opening }) => !photo && !opening);
  if (slot) {
    event.preventDefault();
    void open(slot, file);
  }
});
window.addEventListener("pagehide", (event) => {
  for (const { front, back } of cards) {
    for (const slot of [front, back]) {
      if (!event.persisted) release(slot);
      else if (slot.opening) {
        slot.opening.abort();
        slot.opening = undefined;
        showSlotPhoto(slot);
      }
    }
  }
  stopCardPdfWorker();
  if (event.persisted) return;
  clearResult();
  worker.stop();
});
window.addEventListener("pageshow", (event) => { if (event.persisted) refresh(); });

void takeFile("/id-card-print").catch(() => {});
