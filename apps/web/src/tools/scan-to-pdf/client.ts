import { setAction } from "../shared/file-steps";
import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { formatBytes } from "../../lib/format";
import { moveItem } from "../../lib/pdf-layout";
import { takeFile } from "../../lib/saved-data";
import { wholePhoto } from "../../lib/warp";
import { maxBytes } from "../compress-image/types";
import { cornerDialog, turnCorners, type CornerPhoto } from "../shared/corner-dialog";
import { listenForImages } from "../shared/image-client";
import { imageDownloadLinks } from "../shared/image-downloads";
import { photoWorker } from "../shared/photo-worker";
import { maxScanPages, type OpenedScan, type ScanPage, type ScanRequest } from "./types";

const list = document.querySelector<HTMLOListElement>("#scan-pages")!;
const rowTemplate = document.querySelector<HTMLTemplateElement>("#scan-row")!;
const count = document.querySelector<HTMLElement>("#scan-count")!;
const opening = document.querySelector<HTMLElement>("#scan-opening")!;
const errors = document.querySelector<HTMLElement>("#scan-errors")!;
const camera = document.querySelector<HTMLInputElement>("#scan-camera")!;
const options = document.querySelector<HTMLFieldSetElement>("#scan-settings")!;
const look = document.querySelector<HTMLSelectElement>("#scan-look")!;
const size = document.querySelector<HTMLSelectElement>("#scan-size")!;
const limit = document.querySelector<HTMLInputElement>("#scan-limit")!;
const result = document.querySelector<HTMLElement>("#scan-result")!;
const status = document.querySelector<HTMLElement>("#scan-status")!;
const progress = document.querySelector<HTMLProgressElement>("#scan-progress")!;
const download = document.querySelector<HTMLElement>("#scan-download")!;
const dialog = cornerDialog("page");
const worker = photoWorker(() => new Worker(new URL("../../workers/scan-to-pdf.ts", import.meta.url), { type: "module" }));
const links = imageDownloadLinks();
const lifetime = new AbortController();

interface Page extends ScanPage, CornerPhoto {
  row: HTMLLIElement;
  previewUrl?: string;
  previewTask?: AbortController;
}

let pages: Page[] = [];
const pending: File[] = [];
let adding = false;
let nextId = 0;
let rendering: AbortController | undefined;

function report(message: string) {
  const line = document.createElement("li");
  line.textContent = message;
  errors.append(line);
  errors.hidden = false;
}

function clearResult() {
  setAction();
  rendering?.abort();
  links.reset();
  download.replaceChildren();
  progress.hidden = true;
  result.hidden = true;
  delete result.dataset.state;
}

function requestPage({ id, file, turns, corners }: Page): ScanPage {
  return { id, file, turns, corners };
}

function refresh() {
  clearResult();
  count.hidden = !pages.length;
  count.textContent = pages.length === 1 ? "1 page" : `${pages.length} pages`;
  for (const [i, { row }] of pages.entries()) {
    row.querySelector<HTMLButtonElement>("[data-up]")!.disabled = i === 0;
    row.querySelector<HTMLButtonElement>("[data-down]")!.disabled = i === pages.length - 1;
  }
  if (adding || lifetime.signal.aborted) return;
  if (!pages.length) {
    worker.stop();
    return;
  }
  const bytes = limit.value === "" ? undefined : Math.floor(limit.valueAsNumber * 1000);
  if (!limit.validity.valid || (bytes !== undefined && !Number.isSafeInteger(bytes))) {
    showError("Enter a PDF size of at least 0.001 KB or leave the box empty.");
    return;
  }
  const request: ScanRequest = {
    pages: pages.map(requestPage), look: look.value as ScanRequest["look"], size: size.value as ScanRequest["size"], limit: bytes,
  };
  setAction((signal) => render(request, signal));
}

function showError(message: string) {
  result.hidden = false;
  result.dataset.state = "error";
  status.textContent = message;
}

async function render(request: ScanRequest, stop: AbortSignal) {
  rendering = new AbortController();
  const { signal } = rendering;
  stop.addEventListener("abort", () => { rendering?.abort(); progress.hidden = result.hidden = true; }, { once: true });
  result.hidden = false;
  status.textContent = "Preparing your PDF…";
  progress.value = 0;
  progress.hidden = false;
  try {
    const pdf = await runTask<Blob>(worker.start(), "render", request, {
      signal, onProgress: (value) => { progress.value = value; },
    });
    if (signal.aborted) return;
    const link = links.add(pdf, "scan.pdf");
    link.textContent = "Download PDF";
    status.textContent = `PDF size: ${formatBytes(pdf.size)}`;
    download.replaceChildren(link);
    result.dataset.state = "done";
  } catch (error) {
    if (!signal.aborted) showError((error as Error).message);
  } finally {
    if (!signal.aborted) progress.hidden = true;
  }
}

function setPreview(page: Page, file: Blob) {
  if (page.previewUrl) URL.revokeObjectURL(page.previewUrl);
  page.previewUrl = URL.createObjectURL(file);
  const image = page.row.querySelector("img")!;
  image.src = page.previewUrl;
  image.hidden = false;
}

async function updatePage(page: Page) {
  refresh();
  page.previewTask?.abort();
  page.previewTask = new AbortController();
  const { signal } = page.previewTask;
  page.row.querySelector("img")!.hidden = true;
  try {
    const file = await runTask<Blob>(worker.start(), "preview", requestPage(page), { signal });
    if (!signal.aborted) setPreview(page, file);
  } catch (error) {
    if (!signal.aborted) report(`${page.file.name}: ${(error as Error).message}`);
  }
}

function releasePage(page: Page) {
  page.previewTask?.abort();
  URL.revokeObjectURL(page.url);
  if (page.previewUrl) URL.revokeObjectURL(page.previewUrl);
}

function addRow(id: number, file: File, opened: OpenedScan) {
  const row = (rowTemplate.content.firstElementChild as HTMLLIElement).cloneNode(true) as HTMLLIElement;
  const { width, height } = opened;
  const page: Page = {
    row, id, file, width, height, url: URL.createObjectURL(opened.original), turns: 0,
    corners: opened.corners ?? wholePhoto(width, height),
  };
  const { name } = file;
  row.querySelector("[data-name]")!.textContent = name;
  const warning = row.querySelector<HTMLElement>("[data-edges]")!;
  warning.hidden = Boolean(opened.corners);
  row.querySelector("img")!.alt = `Page preview for ${name}`;
  setPreview(page, opened.preview);
  function action(key: string, label: string, clicked: (button: HTMLButtonElement) => void) {
    const button = row.querySelector<HTMLButtonElement>(`[data-${key}]`)!;
    button.setAttribute("aria-label", label);
    button.addEventListener("click", () => clicked(button));
  }
  function move(direction: number, button: HTMLButtonElement) {
    const from = pages.indexOf(page);
    const neighbour = pages[from + direction];
    if (!neighbour) return;
    pages = moveItem(pages, from, from + direction);
    if (direction < 0) neighbour.row.before(row);
    else neighbour.row.after(row);
    refresh();
    if (button.disabled) row.querySelector<HTMLButtonElement>(direction < 0 ? "[data-down]" : "[data-up]")!.focus();
    else button.focus();
  }
  action("turn", `Turn ${name}`, () => { turnCorners(page); void updatePage(page); });
  action("adjust", `Adjust ${name}`, () => {
    dialog.open(page, `Adjust ${name}`, name, (corners) => {
      if (corners === page.corners) return;
      page.corners = corners;
      warning.hidden = true;
      void updatePage(page);
    });
  });
  action("up", `Move ${name} up`, (button) => move(-1, button));
  action("down", `Move ${name} down`, (button) => move(1, button));
  action("remove", `Remove ${name}`, () => {
    const index = pages.indexOf(page);
    pages.splice(index, 1);
    releasePage(page);
    row.remove();
    refresh();
    const next = pages[Math.min(index, pages.length - 1)];
    (next?.row.querySelector<HTMLButtonElement>("[data-remove]") ?? document.querySelector<HTMLInputElement>("#images"))?.focus();
  });
  pages.push(page);
  list.append(row);
  refresh();
}

async function openPhotos() {
  adding = true;
  refresh();
  const { signal } = lifetime;
  let file: File | undefined;
  while (!signal.aborted && (file = pending.shift())) {
    const id = nextId++;
    opening.textContent = `Opening ${file.name}…`;
    opening.hidden = false;
    try {
      const opened = await runTask<OpenedScan>(worker.start(), "inspect", { file, id }, { signal });
      if (!signal.aborted) addRow(id, file, opened);
    } catch (error) {
      if (!signal.aborted) report(`${file.name}: ${(error as Error).message}`);
    }
  }
  opening.hidden = true;
  adding = false;
  refresh();
}

function add(files: FileList | File[]) {
  if (dialog.isOpen || lifetime.signal.aborted) return;
  if (pending.length === 0 && !adding) {
    errors.replaceChildren();
    errors.hidden = true;
  }
  let tooMany = false;
  for (const file of files) {
    if (file.size > maxBytes) report(`${file.name}: Choose a photo of 25 MB or less.`);
    else if (pages.length + pending.length + Number(adding) >= maxScanPages) tooMany = true;
    else pending.push(file);
  }
  if (tooMany) report("Choose up to 50 photos for one PDF.");
  if (!adding && pending.length) void openPhotos();
}

listenForImages(add);
document.querySelector("#scan-camera-button")!.addEventListener("click", () => camera.click());
camera.addEventListener("change", () => {
  if (camera.files?.length) add(camera.files);
  camera.value = "";
});
options.addEventListener("input", refresh);
takeFile("/scan-to-pdf").then((file) => { if (file) add([file]); }).catch(() => {});
window.addEventListener("pagehide", (event) => {
  if (event.persisted) return;
  lifetime.abort();
  clearResult();
  for (const page of pages) releasePage(page);
  worker.stop();
});
