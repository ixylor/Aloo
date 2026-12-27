import { setAction } from "../shared/file-steps";
import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { formatBytes } from "../../lib/format";
import { jointPhotoArea } from "../../lib/joint-photo";
import { sheetDpi } from "../../lib/print-sheet";
import { takeFile } from "../../lib/saved-data";
import { facePosition } from "../shared/crop-frame";
import { faceCropDialog } from "../shared/face-crop-dialog";
import { imageDownloadLinks } from "../shared/image-downloads";
import { listenForPhotoSlot, photoSlotPrompt } from "../shared/photo-slot";
import { photoWorker } from "../shared/photo-worker";
import { jointBoxes, jointLimits, modes, type JointPhoto, type JointRequest, type JointSettings, type Mode } from "./settings";

function select<T extends HTMLElement>(id: string) {
  return document.querySelector<T>("#" + id)!;
}

const kind = select<HTMLSelectElement>("joint-kind");
const name = select<HTMLInputElement>("joint-name");
const date = select<HTMLInputElement>("joint-date");
const width = select<HTMLInputElement>("joint-width");
const height = select<HTMLInputElement>("joint-height");
const max = select<HTMLInputElement>("joint-max");
const min = select<HTMLInputElement>("joint-min");
const cm = select("joint-cm");
const firstSlot = select("joint-first");
const secondSlot = select("joint-second");
const swap = select<HTMLButtonElement>("joint-swap");
const result = select("joint-result");
const status = select("joint-status");
const progress = select<HTMLProgressElement>("joint-progress");
const preview = select<HTMLImageElement>("joint-preview");
const download = select("joint-download");
const worker = photoWorker(() => new Worker(new URL("../../workers/joint-photo.ts", import.meta.url), { type: "module" }));
const links = imageDownloadLinks();

interface Photo extends JointPhoto {
  url: string;
  size: { width: number; height: number };
}

interface Slot {
  photo?: Photo;
  opening?: AbortController;
  openingName?: string;
  error?: string;
}

const first: Slot = {};
const second: Slot = {};
const signature: Slot = {};
let mode: Mode = "side";
let pickedFirst = false;
let disposed = false;
let preparing: AbortController | undefined;

function currentSecond() {
  return mode === "signature" ? signature : second;
}

function settings(): JointSettings {
  return {
    kind: mode, name: name.value, date: date.value,
    width: width.valueAsNumber, height: height.valueAsNumber,
    minKB: min.value === "" && !min.validity.badInput ? 0 : min.valueAsNumber, maxKB: max.valueAsNumber,
  };
}

function clearResult() {
  setAction();
  preparing?.abort();
  links.reset();
  download.replaceChildren();
  preview.removeAttribute("src");
  preview.hidden = progress.hidden = true;
  delete result.dataset.state;
}

function message(text: string, error = false) {
  status.textContent = text;
  if (error) result.dataset.state = "error";
}

function showSlot(element: HTMLElement, slot: Slot, label: string, adjustLabel?: string) {
  element.querySelector("[data-file-title]")!.textContent = label;
  element.querySelector("input")!.setAttribute("aria-label", label);
  photoSlotPrompt(element, Boolean(slot.photo));
  const fileStatus = element.querySelector<HTMLElement>("[data-file-status]")!;
  fileStatus.textContent = slot.opening ? `Opening ${slot.openingName}…` : slot.photo?.file.name ?? "";
  fileStatus.hidden = !fileStatus.textContent;
  const error = element.querySelector<HTMLElement>("[data-file-error]")!;
  error.textContent = slot.error ?? "";
  error.hidden = !slot.error;
  const adjust = element.querySelector<HTMLButtonElement>("[data-adjust]")!;
  adjust.textContent = adjustLabel ?? "";
  adjust.hidden = !adjustLabel || !slot.photo || Boolean(slot.opening);
}

function refresh() {
  clearResult();
  const activeSecond = currentSecond();
  showSlot(firstSlot, first, mode === "side" ? "First person" : "Photo",
    mode === "side" ? "Adjust first person" : "Adjust photo");
  showSlot(secondSlot, activeSecond, mode === "signature" ? "Signature" : "Second person",
    mode === "side" ? "Adjust second person" : undefined);
  secondSlot.hidden = mode === "caption";
  swap.hidden = mode !== "side" || !first.photo || !second.photo || Boolean(first.opening || second.opening);

  const options = settings();
  let sizeError = "";
  try {
    jointPhotoArea({ ...options, lines: 0 });
    const inCm = (pixels: number) => (pixels * 2.54 / sheetDpi).toFixed(2);
    cm.textContent = `${inCm(options.width)} × ${inCm(options.height)} cm at ${sheetDpi} DPI`;
  } catch (error) {
    cm.textContent = "";
    sizeError = (error as Error).message;
  }

  if (first.opening || (!secondSlot.hidden && activeSecond.opening)) return message("Opening your picture…");
  if (!first.photo) return message(mode === "side" ? "Add the first photo." : "Add the photo.");
  if (!secondSlot.hidden && !activeSecond.photo) {
    return message(mode === "side" ? "Add the second photo." : "Add the signature.");
  }
  if (mode === "caption" && !options.name.trim() && !options.date.trim()) return message("Type a name or a date.");
  if (sizeError) return message(sizeError, true);
  try {
    jointLimits(options);
  } catch (error) {
    return message((error as Error).message, true);
  }

  const request = { ...options, first: first.photo, second: secondSlot.hidden ? undefined : activeSecond.photo };
  setAction((signal) => prepare(request, signal));
}

async function prepare(request: JointRequest, stop: AbortSignal) {
  preparing = new AbortController();
  const { signal } = preparing;
  stop.addEventListener("abort", () => { preparing?.abort(); progress.hidden = true; }, { once: true });
  progress.value = 0;
  progress.hidden = false;
  try {
    const blob = await runTask<Blob>(worker.start(), "render", request, {
      signal, onProgress: (value) => { progress.value = value; },
    });
    if (signal.aborted) return;
    const link = links.add(blob, modes[request.kind].filename);
    preview.src = link.href;
    preview.hidden = false;
    download.append(link);
    message(`${request.width} × ${request.height} px · ${formatBytes(blob.size)}`);
    result.dataset.state = "done";
  } catch (error) {
    if (!signal.aborted) message((error as Error).message, true);
  } finally {
    if (!signal.aborted) progress.hidden = true;
  }
}

async function open(slot: Slot, file: File) {
  if (slot === first) pickedFirst = true;
  slot.opening?.abort();
  if (slot.photo) URL.revokeObjectURL(slot.photo.url);
  slot.photo = undefined;
  slot.opening = new AbortController();
  const { signal } = slot.opening;
  slot.error = undefined;
  slot.openingName = file.name;
  refresh();
  try {
    const { width, height, blob } = await runTask<Photo["size"] & { blob: Blob }>(worker.start(), "preview", file, { signal });
    if (signal.aborted) return;
    slot.photo = { file, size: { width, height }, url: URL.createObjectURL(blob), position: facePosition, zoom: 1 };
  } catch (error) {
    if (!signal.aborted) slot.error = `${file.name} — ${(error as Error).message}`;
  } finally {
    if (!signal.aborted) {
      slot.opening = undefined;
      if (slot === first || (!secondSlot.hidden && slot === currentSecond())) refresh();
    }
  }
}

let cropSlot: "first" | "second" = "first";
const adjust = faceCropDialog(select<HTMLDialogElement>("joint-crop"),
  () => jointBoxes(settings())[cropSlot]!, refresh);

function adjustPhoto(slot: "first" | "second", photo?: Photo) {
  if (!photo) return;
  try {
    jointBoxes(settings());
  } catch (error) {
    message((error as Error).message, true);
    return;
  }
  cropSlot = slot;
  adjust(photo, `Adjust ${photo.file.name}`);
}

firstSlot.querySelector("[data-adjust]")!.addEventListener("click", () => adjustPhoto("first", first.photo));
secondSlot.querySelector("[data-adjust]")!.addEventListener("click", () => adjustPhoto("second", second.photo));
listenForPhotoSlot(firstSlot, (file) => void open(first, file));
listenForPhotoSlot(secondSlot, (file) => void open(currentSecond(), file));

document.addEventListener("paste", (event) => {
  const file = Array.from(event.clipboardData?.files ?? []).find((item) => item.type.startsWith("image/"));
  if (!file) return;
  const target = event.target as HTMLElement;
  if (target.matches('input:not([type="file"])') || target.closest("dialog")) return;
  const slot = firstSlot.contains(target) || secondSlot.hidden ? first
    : secondSlot.contains(target) || first.photo || first.opening ? currentSecond() : first;
  event.preventDefault();
  void open(slot, file);
});

swap.addEventListener("click", () => {
  [first.photo, second.photo] = [second.photo, first.photo];
  first.error = second.error = undefined;
  refresh();
});
select("joint-settings").addEventListener("input", (event) => {
  if (event.target instanceof HTMLInputElement && event.target.type !== "file") refresh();
});
kind.addEventListener("change", () => {
  mode = kind.value as Mode;
  width.value = String(modes[mode].width);
  height.value = String(modes[mode].height);
  refresh();
});

refresh();
takeFile("/joint-photo").then((incoming) => {
  if (incoming && !pickedFirst && !disposed) void open(first, incoming);
}).catch(() => {
  if (!pickedFirst && !disposed) {
    first.error = "Could not check for a photo from the homepage. You can add it here.";
    refresh();
  }
});

window.addEventListener("pagehide", (event) => {
  if (event.persisted) return;
  disposed = true;
  clearResult();
  for (const slot of [first, second, signature]) {
    slot.opening?.abort();
    if (slot.photo) URL.revokeObjectURL(slot.photo.url);
  }
  worker.stop();
});
