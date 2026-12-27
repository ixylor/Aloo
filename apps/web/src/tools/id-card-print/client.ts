import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { cardSheets, maxCardCopies, maxCards, type CardLayout, type Side } from "../../lib/card-sheet";
import { checkPaperPixels, maxSheets, papers, type Size } from "../../lib/print-sheet";
import { usableCorners, wholePhoto, type Corners, type Point } from "../../lib/warp";
import { sheetOutput, sheetWorker } from "../shared/sheet-output";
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
const dialog = document.querySelector<HTMLDialogElement>("#card-adjust")!;
const title = dialog.querySelector("h2")!;
const stage = document.querySelector<HTMLElement>("#card-corner-photo")!;
const photoImage = stage.querySelector("img")!;
const guides = stage.querySelector("canvas")!;
const handles = [...stage.querySelectorAll("button")];
const cornerError = document.querySelector<HTMLElement>("#card-corner-error")!;

const worker = sheetWorker(() => new Worker(new URL("../../workers/id-card-print.ts", import.meta.url), { type: "module" }));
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
let adjustment: { photo: Photo; corners: Corners; size: Size } | undefined;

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
      slot.element.querySelector("[data-prompt]")!.textContent = slot.photo ? "Choose a different photo" : "Choose a photo, or drop it here";
      refresh();
    }
  }
}

function oriented(photo: Photo): Size {
  return photo.turns % 2 ? { width: photo.height, height: photo.width } : photo;
}

function turn(photo: Photo) {
  const { height } = oriented(photo);
  const [a, b, c, d] = photo.corners;
  const clockwise = ({ x, y }: Point) => ({ x: height - y, y: x });
  photo.corners = [clockwise(d), clockwise(a), clockwise(b), clockwise(c)];
  photo.turns = (photo.turns + 1) % 4;
  refresh();
}

function startAdjustment(photo: Photo, side: Side) {
  const size = oriented(photo), ratio = size.width / size.height;
  adjustment = { photo, corners: photo.corners, size };
  title.textContent = side === "front" ? "Adjust front" : "Adjust back";
  photoImage.alt = side === "front" ? "Front photo" : "Back photo";
  photoImage.src = photo.url;
  photoImage.style.width = photo.turns % 2 ? `${100 / ratio}%` : "100%";
  photoImage.style.height = photo.turns % 2 ? `${100 * ratio}%` : "100%";
  photoImage.style.transform = `translate(-50%, -50%) rotate(${90 * photo.turns}deg)`;
  stage.style.aspectRatio = String(ratio);
  stage.style.width = `min(100%, ${52 * ratio}dvh)`;
  cornerError.textContent = "";
  dialog.showModal();
  drawCorners();
}

function drawCorners() {
  if (!adjustment) return;
  const { corners, size } = adjustment;
  const { width, height } = stage.getBoundingClientRect();
  guides.width = Math.max(1, Math.round(width * devicePixelRatio));
  guides.height = Math.max(1, Math.round(height * devicePixelRatio));
  const context = guides.getContext("2d");
  context?.beginPath();
  for (const [index, point] of corners.entries()) {
    const x = point.x / size.width, y = point.y / size.height;
    handles[index].style.left = `${100 * x}%`;
    handles[index].style.top = `${100 * y}%`;
    if (index === 0) context?.moveTo(x * guides.width, y * guides.height);
    else context?.lineTo(x * guides.width, y * guides.height);
  }
  if (context) {
    context.closePath();
    context.strokeStyle = "#1a1b4b";
    context.lineWidth = 4 * devicePixelRatio;
    context.stroke();
    context.strokeStyle = "#ffb020";
    context.lineWidth = 2 * devicePixelRatio;
    context.stroke();
  }
}

function moveCorner(index: number, x: number, y: number) {
  if (!adjustment) return;
  const { size } = adjustment;
  const corners: [Point, Point, Point, Point] = [...adjustment.corners];
  corners[index] = { x: Math.min(size.width, Math.max(0, x)), y: Math.min(size.height, Math.max(0, y)) };
  if (!usableCorners(corners, size.width, size.height)) {
    cornerError.textContent = "Those corners do not make a usable shape. Move them around the edge of the card without crossing them.";
    return;
  }
  cornerError.textContent = "";
  adjustment.corners = corners;
  drawCorners();
}

const arrows = new Map([
  ["ArrowLeft", { x: -1, y: 0 }], ["ArrowRight", { x: 1, y: 0 }],
  ["ArrowUp", { x: 0, y: -1 }], ["ArrowDown", { x: 0, y: 1 }],
]);
for (const [index, handle] of handles.entries()) {
  let drag: { id: number; dx: number; dy: number } | undefined;
  handle.addEventListener("pointerdown", (event) => {
    if (!adjustment || drag || event.button !== 0) return;
    const box = stage.getBoundingClientRect(), point = adjustment.corners[index];
    drag = { id: event.pointerId, dx: event.clientX - box.left - box.width * point.x / adjustment.size.width,
      dy: event.clientY - box.top - box.height * point.y / adjustment.size.height };
    handle.setPointerCapture(event.pointerId);
  });
  handle.addEventListener("pointermove", (event) => {
    if (!adjustment || drag?.id !== event.pointerId) return;
    const box = stage.getBoundingClientRect(), { size } = adjustment;
    moveCorner(index, (event.clientX - box.left - drag.dx) * size.width / box.width,
      (event.clientY - box.top - drag.dy) * size.height / box.height);
  });
  handle.addEventListener("lostpointercapture", () => { drag = undefined; });
  handle.addEventListener("keydown", (event) => {
    const direction = arrows.get(event.key);
    if (!adjustment || !direction) return;
    event.preventDefault();
    const point = adjustment.corners[index];
    const step = event.shiftKey ? 10 : 1;
    moveCorner(index, point.x + direction.x * step, point.y + direction.y * step);
  });
}
new ResizeObserver(() => { if (dialog.open) drawCorners(); }).observe(stage);

document.querySelector("#card-reset")!.addEventListener("click", () => {
  if (!adjustment) return;
  adjustment.corners = wholePhoto(adjustment.size.width, adjustment.size.height);
  cornerError.textContent = "";
  drawCorners();
});
document.querySelector("#card-done")!.addEventListener("click", () => {
  if (adjustment) adjustment.photo.corners = adjustment.corners;
  dialog.close();
  refresh();
});
dialog.addEventListener("close", () => {
  adjustment = undefined;
  photoImage.removeAttribute("src");
});

function wireSlot(row: HTMLElement, side: Side): Slot {
  const element = row.querySelector<HTMLElement>(`[data-side=${side}]`)!;
  const slot: Slot = { element };
  const picker = element.querySelector("input")!;
  const drop = element.querySelector<HTMLElement>(".drop")!;
  picker.addEventListener("change", () => {
    if (picker.files?.[0]) void open(slot, picker.files[0]);
    picker.value = "";
  });
  drop.addEventListener("dragover", (event) => {
    if (!event.dataTransfer?.types.includes("Files")) return;
    event.preventDefault();
    drop.dataset.drag = "";
  });
  drop.addEventListener("dragleave", () => { delete drop.dataset.drag; });
  drop.addEventListener("drop", (event) => {
    delete drop.dataset.drag;
    const file = event.dataTransfer?.files[0];
    if (!file) return;
    event.preventDefault();
    if (!slot.photo && !slot.opening) void open(slot, file);
  });
  element.querySelector("[data-turn]")!.addEventListener("click", () => { if (slot.photo) turn(slot.photo); });
  element.querySelector("[data-adjust]")!.addEventListener("click", () => {
    if (slot.photo) startAdjustment(slot.photo, side);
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
  if (dialog.open) return;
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
