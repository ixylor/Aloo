import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { editedName } from "../../lib/pdf-pages";
import { dateText, fittedBox, maxSignBytes, maxSignMarks, signLines, type SignMark } from "../../lib/pdf-sign";
import { capHeight, isPlainText, textWidth } from "../../lib/pdf-stamp";
import { takeFile } from "../../lib/saved-data";
import type { LockReply, MarkedReply, PageSizesReply } from "../../workers/pdfedit";
import type { SignPictureRequest, SignRequest } from "../../workers/pdf-sign";
import type { Stroke } from "../signature-maker/strokes";
import { editCoverBoxes } from "../shared/cover-boxes";
import { listenForImages } from "../shared/image-client";
import { element, isPdf, messageOf, pdfWorker, resultRow, stopPdfWorker } from "../shared/pdf-client";

const $ = <T extends HTMLElement>(id: string) => document.querySelector<T>(`#${id}`)!;
const stage = $("sign-stage");
const canvas = $<HTMLCanvasElement>("sign-page-picture");
const settings = $<HTMLFieldSetElement>("sign-options");
const previous = $<HTMLButtonElement>("sign-previous");
const next = $<HTMLButtonElement>("sign-next");
const repeat = $<HTMLButtonElement>("sign-repeat");
const go = $<HTMLButtonElement>("sign-go");
const draw = $<HTMLButtonElement>("sign-draw");
const picture = $<HTMLInputElement>("sign-picture");
const words = $<HTMLInputElement>("sign-words");
const size = $<HTMLInputElement>("sign-size");
const colour = $<HTMLSelectElement>("sign-colour");
const results = $("sign-results");
const limit = $("sign-limit");
const links: string[] = [];
type Box = SignMark & { id: number };
type Kind = Box["kind"];
const names = { picture: "Signature", text: "Text", date: "Date", tick: "Tick", cross: "Cross" };
const onPages = new Map<number, Box[]>();
const photos = new Map<number, { blob: Blob; url: string }>();
let identity = 0;
let current: ({ file: File; page: number } & PageSizesReply) | undefined;
let input: AbortController | undefined;
let saving: AbortController | undefined;
let stopPreview: (() => void) | undefined;
let drawing = false;
let addingPicture = false;

const isText = (box?: Box): box is Extract<Box, { text: string }> => box?.kind === "text" || box?.kind === "date";
const svg = <K extends keyof SVGElementTagNameMap>(tag: K) => document.createElementNS("http://www.w3.org/2000/svg", tag);
const attributes = (node: SVGElement, values: Record<string, string | number>) => {
  for (const [name, value] of Object.entries(values)) node.setAttribute(name, String(value));
};
const measure = document.createElement("canvas").getContext("2d");

function preview(fill: HTMLElement, box: Box) {
  if (box.kind === "picture") {
    if (!fill.firstChild) {
      const image = element("img");
      image.alt = "";
      image.src = photos.get(box.picture)!.url;
      fill.append(image);
    }
    return;
  }
  const page = current!.sizes[box.page];
  const width = box.width / canvas.width * page.width;
  const height = box.height / canvas.height * page.height;
  const art = svg("svg");
  attributes(art, { viewBox: `0 0 ${width} ${height}`, "aria-hidden": "true" });
  if (isText(box)) {
    const text = svg("text");
    const plain = isPlainText(box.text);
    const family = plain ? "Helvetica, Arial, sans-serif" : 'system-ui, "Segoe UI", "Nirmala UI", "Noto Sans Devanagari", sans-serif';
    if (measure) measure.font = `100px ${family}`;
    const across = plain ? textWidth(box.text, 1) : (measure?.measureText(box.text).width ?? 100) / 100;
    const font = Math.min(box.size, height, width / Math.max(0.01, across));
    attributes(text, { x: width / 2, y: (height + font * capHeight) / 2, "text-anchor": "middle",
      "font-family": family, "font-size": font, fill: box.colour });
    text.textContent = box.text;
    art.append(text);
  } else if (box.kind === "tick" || box.kind === "cross") {
    const square = fittedBox({ x: 0, y: 0, width, height }, { width: 1, height: 1 });
    for (const line of signLines[box.kind]) {
      const path = svg("polyline");
      attributes(path, { points: line.map(([x, y]) => `${square.x + x * square.width},${square.y + y * square.height}`).join(" "),
        fill: "none", stroke: box.colour, "stroke-width": square.width * 0.09, "stroke-linecap": "round", "stroke-linejoin": "round" });
      art.append(path);
    }
  }
  fill.replaceChildren(art);
}

const editor = editCoverBoxes<Box>({
  stage, surface: canvas, add: draw, limit, list: $<HTMLUListElement>("sign-boxes"), begin: refresh,
  marks: {
    maximum: maxSignMarks,
    label: (box, boxes) => `${names[box.kind]} ${boxes.filter((each) => each.kind === box.kind).indexOf(box) + 1}`,
    render: preview,
    select(box) {
      showWords(box);
      refresh();
    },
    move: clearResult,
  },
  change() {
    if (!current) return;
    const boxes = editor.boxes.map((box) => {
      const x = box.x / canvas.width;
      const y = box.y / canvas.height;
      return { ...box, x, y, width: Math.min(1 - x, box.width / canvas.width), height: Math.min(1 - y, box.height / canvas.height) };
    });
    if (boxes.length) onPages.set(current.page, boxes);
    else onPages.delete(current.page);
    const used = new Set(allMarks().flatMap((box) => box.kind === "picture" ? [box.picture] : []));
    for (const [id, photo] of photos) if (!used.has(id)) {
      URL.revokeObjectURL(photo.url);
      photos.delete(id);
    }
    clearResult();
    refresh();
  },
});

const allMarks = () => [...onPages.values()].flat();

function showWords(box?: Box) {
  $("sign-words-options").hidden = !isText(box);
  if (!isText(box)) return;
  words.value = box.text;
  size.valueAsNumber = box.size;
  colour.value = box.colour;
}

function setError(message = "") {
  const error = $("sign-error");
  error.textContent = message;
  error.hidden = !message;
}

function clearResult() {
  saving?.abort();
  saving = undefined;
  for (const url of links.splice(0)) URL.revokeObjectURL(url);
  results.replaceChildren();
  results.hidden = true;
}

function otherPages(box?: Box) {
  return box && current ? current.sizes.flatMap((_, page) =>
    page !== box.page && !onPages.get(page)?.some(({ id }) => id === box.id) ? [page] : []) : [];
}

function refresh() {
  const marks = allMarks();
  const pages = onPages.size;
  const busy = drawing || addingPicture || editor.dragging;
  const selected = editor.selected;
  const copies = otherPages(selected).length;
  const full = marks.length >= maxSignMarks;
  const pageHidden = Boolean(stage.hidden);
  for (const control of settings.querySelectorAll<HTMLInputElement | HTMLButtonElement>("[data-add]")) {
    control.disabled = pageHidden || busy || full;
  }
  previous.disabled = !current || busy || current.page === 0;
  next.disabled = !current || busy || current.page >= current.sizes.length - 1;
  repeat.disabled = busy || pageHidden || !copies || marks.length + copies > maxSignMarks;
  limit.hidden = !full && marks.length + copies <= maxSignMarks;
  limit.textContent = full ? "You can use up to 200 marks." : "There is not room for a copy on every page within the 200-mark limit.";
  $("sign-count").textContent = `${marks.length} ${marks.length === 1 ? "mark" : "marks"} on ${pages} ${pages === 1 ? "page" : "pages"}`;
  go.disabled = busy || Boolean(saving) || !marks.length || marks.some((mark) => isText(mark) && !mark.text.trim());
}

async function showPage(page: number) {
  if (!current || !input || drawing) return;
  const { signal } = input;
  const { file, sizes } = current;
  drawing = true;
  current.page = page;
  stage.hidden = true;
  editor.show();
  showWords();
  $("sign-page").textContent = `Page ${page + 1} of ${sizes.length}`;
  setError();
  refresh();
  try {
    const { renderPage, stopPdfRenderWorker } = await import("../../lib/pdf-render-client");
    signal.throwIfAborted();
    stopPreview = stopPdfRenderWorker;
    const bitmap = await renderPage(file, page, { width: 600, maxPixels: 4_000_000, signal });
    try {
      signal.throwIfAborted();
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("This browser could not show this page.");
      context.drawImage(bitmap, 0, 0);
      editor.show(canvas, onPages.get(page)?.map((box) => ({ ...box, x: box.x * canvas.width, y: box.y * canvas.height,
        width: box.width * canvas.width, height: box.height * canvas.height })));
      stage.hidden = false;
    } finally {
      bitmap.close();
    }
  } catch (error) {
    if (!signal.aborted) setError(messageOf(error, "This page could not be shown."));
  } finally {
    if (!signal.aborted) {
      drawing = false;
      refresh();
    }
  }
}

function reset() {
  input?.abort();
  clearResult();
  stopPreview?.();
  stopPdfWorker();
  for (const { url } of photos.values()) URL.revokeObjectURL(url);
  photos.clear();
  onPages.clear();
  editor.show();
  current = undefined;
  drawing = addingPicture = false;
  stage.hidden = settings.hidden = $("sign-locked").hidden = true;
  $("sign-status").textContent = "";
  canvas.width = canvas.height = 1;
  setError();
  refresh();
}

async function open(files: ArrayLike<File>) {
  reset();
  const file = files[0];
  if (files.length !== 1 || !file || !isPdf(file)) return setError("Choose one PDF.");
  if (file.size > maxSignBytes) return setError("Choose a PDF up to 100 MB.");
  const { signal } = input = new AbortController();
  $("sign-status").textContent = "Opening the PDF...";
  try {
    const { state } = await runTask<LockReply>(pdfWorker(), "lockState", { file }, { signal });
    if (state !== "none") {
      $("sign-locked").hidden = false;
      return;
    }
    const { sizes } = await runTask<PageSizesReply>(pdfWorker(), "pageSizes", { file }, { signal });
    signal.throwIfAborted();
    current = { file, sizes, page: 0 };
    settings.hidden = false;
    await showPage(0);
  } catch (error) {
    if (!signal.aborted) setError(messageOf(error, "This PDF could not be opened."));
  } finally {
    if (!signal.aborted) $("sign-status").textContent = current ? file.name : "";
  }
}

function place(kind: Kind, photoId = 0) {
  if (!current || stage.hidden || allMarks().length >= maxSignMarks) return;
  const page = current.page;
  const pageSize = current.sizes[page];
  const bounds = canvas.getBoundingClientRect();
  const middle = (start: number, length: number, viewport: number) => {
    const near = Math.max(0, start);
    const far = Math.min(viewport, start + length);
    return far > near ? ((near + far) / 2 - start) / length : 0.5;
  };
  const symbol = kind === "tick" || kind === "cross";
  const width = Math.max(1, canvas.width * (symbol ? 0.12 : kind === "picture" ? 0.35 : 0.55));
  const height = Math.max(1, Math.min(canvas.height * 0.28,
    kind === "picture" ? canvas.height * 0.18 : symbol ? width : 30 / pageSize.height * canvas.height));
  const x = Math.min(canvas.width - width, Math.max(0, middle(bounds.left, bounds.width, innerWidth) * canvas.width - width / 2));
  const y = Math.min(canvas.height - height, Math.max(0, middle(bounds.top, bounds.height, innerHeight) * canvas.height - height / 2));
  const box = { id: ++identity, page, x, y, width, height };
  if (kind === "picture") editor.addBox({ ...box, kind, picture: photoId });
  else if (symbol) editor.addBox({ ...box, kind, colour: "#151515" });
  else editor.addBox({ ...box, kind, colour: "#151515", size: 18, text: kind === "date" ? dateText() : "" });
  document.activeElement?.scrollIntoView({ block: "nearest" });
}

function editWords() {
  const box = editor.selected;
  if (!isText(box)) return;
  const pointSize = size.valueAsNumber;
  editor.updateSelected({ ...box, text: words.value, colour: colour.value,
    size: Number.isFinite(pointSize) ? Math.max(6, Math.min(200, pointSize)) : box.size });
}

async function addPicture(request: SignPictureRequest) {
  if (!input || !current || addingPicture) return;
  const { signal } = input;
  addingPicture = true;
  refresh();
  setError();
  try {
    const blob = await runTask<Blob>(pdfWorker(), "signPicture", request, { signal });
    signal.throwIfAborted();
    const id = identity + 1;
    photos.set(id, { blob, url: URL.createObjectURL(blob) });
    if (dialog.open) dialog.close();
    place("picture", id);
  } catch (error) {
    if (!signal.aborted) {
      if (dialog.open) dialog.close();
      setError(messageOf(error, "This signature could not be added."));
    }
  } finally {
    if (!signal.aborted) {
      addingPicture = false;
      refresh();
    }
  }
}

async function make() {
  if (!current || go.disabled) return;
  clearResult();
  const controller = saving = new AbortController();
  const { signal } = controller;
  const { file } = current;
  const pictures = [...photos.values()].map(({ blob }) => blob);
  const ids = [...photos.keys()];
  const marks = allMarks().map((mark) => mark.kind === "picture" ? { ...mark, picture: ids.indexOf(mark.picture) } : mark);
  const request: SignRequest = { file, marks, pictures };
  const row = resultRow(results, "Making the PDF...", links, controller);
  refresh();
  try {
    const reply = await runTask<MarkedReply>(pdfWorker(), "sign", request, { signal, onProgress: (value) => { row.progress.value = value; } });
    signal.throwIfAborted();
    row.done(editedName(file.name, "signed"), reply.blob, reply.pages, reply.milliseconds);
    row.row.append(element("p", "This puts a picture of your signature on the page. It is not a digital signature (DSC), which some government sites ask for. Sign only with your own signature."));
  } catch (error) {
    if (!signal.aborted) row.fail(error);
  } finally {
    if (saving === controller) {
      saving = undefined;
      refresh();
    }
  }
}

const dialog = $<HTMLDialogElement>("sign-dialog");
const pad = $<HTMLCanvasElement>("sign-pad");
const ink = $<HTMLSelectElement>("sign-ink");
const undo = $<HTMLButtonElement>("sign-undo");
const clear = $<HTMLButtonElement>("sign-clear");
const put = $<HTMLButtonElement>("sign-put");
const context = pad.getContext("2d");
const strokes: Stroke[] = [];
let active: { id: number; stroke: Stroke } | undefined;
let pen: typeof import("../signature-maker/strokes") | undefined;

function updatePad() {
  put.disabled = !strokes.length || Boolean(active) || addingPicture;
  undo.disabled = clear.disabled = !strokes.length || Boolean(active);
}

function redrawPad() {
  context?.clearRect(0, 0, pad.width, pad.height);
  if (context) pen?.drawStrokes(context, strokes);
  updatePad();
}

function trace(event: PointerEvent) {
  if (!context || active?.id !== event.pointerId) return;
  const rect = pad.getBoundingClientRect();
  const { stroke } = active;
  const points = event.getCoalescedEvents?.();
  for (const point of points?.length ? points : [event]) {
    const x = Math.max(0, Math.min(pad.width, (point.clientX - rect.left) / rect.width * pad.width));
    const y = Math.max(0, Math.min(pad.height, (point.clientY - rect.top) / rect.height * pad.height));
    if (stroke.points.at(-1)?.x === x && stroke.points.at(-1)?.y === y) continue;
    const width = event.pointerType === "pen" && point.pressure ? 6 * (0.35 + 1.3 * point.pressure) : 6;
    stroke.points.push({ x, y, width });
    pen?.drawStrokePart(context, stroke, stroke.points.length - 1);
  }
}

function finishStroke(event: PointerEvent) {
  if (!context || active?.id !== event.pointerId) return;
  if (event.type === "pointerup") trace(event);
  const { stroke } = active;
  if (stroke.points.length > 1) pen?.drawStrokePart(context, stroke, stroke.points.length - 1, true);
  strokes.push(stroke);
  active = undefined;
  updatePad();
}

draw.addEventListener("click", async () => {
  try {
    if (!context) throw new Error("No drawing");
    pen ??= await import("../signature-maker/strokes");
    if (!dialog.open && !draw.disabled) dialog.showModal();
  } catch {
    setError("The drawing pad could not open. Check your connection and try again.");
  }
});
dialog.addEventListener("close", () => { active = undefined; strokes.length = 0; redrawPad(); });
pad.addEventListener("pointerdown", (event) => {
  if (!context || active || event.button !== 0 || addingPicture) return;
  event.preventDefault();
  pad.setPointerCapture(event.pointerId);
  active = { id: event.pointerId, stroke: { colour: ink.value, points: [] } };
  trace(event);
  updatePad();
});
pad.addEventListener("pointermove", trace);
for (const event of ["pointerup", "pointercancel", "lostpointercapture"] as const) pad.addEventListener(event, finishStroke);
undo.addEventListener("click", () => { strokes.pop(); redrawPad(); });
clear.addEventListener("click", () => { strokes.length = 0; redrawPad(); });
put.addEventListener("click", () => { void addPicture({ strokes }); put.disabled = true; });
picture.addEventListener("change", () => {
  const file = picture.files?.[0];
  if (file) void addPicture({ file });
  picture.value = "";
});
for (const kind of ["text", "date", "tick", "cross"] as const) $(`sign-${kind}`).addEventListener("click", () => place(kind));
for (const control of [words, size, colour]) control.addEventListener("input", editWords);
size.addEventListener("change", () => { if (isText(editor.selected)) size.valueAsNumber = editor.selected.size; });
previous.addEventListener("click", () => { if (current) void showPage(current.page - 1); });
next.addEventListener("click", () => { if (current) void showPage(current.page + 1); });
repeat.addEventListener("click", () => {
  const selected = editor.selected;
  if (!selected || repeat.disabled) return;
  const mark = onPages.get(selected.page)?.find(({ id }) => id === selected.id);
  if (!mark) return;
  for (const page of otherPages(mark)) onPages.set(page, [...onPages.get(page) ?? [], { ...mark, page }]);
  clearResult();
  refresh();
});
go.addEventListener("click", () => void make());
listenForImages((files) => void open(files), isPdf);
takeFile("/sign-pdf").then((file) => { if (file && !input) void open([file]); }).catch(() => {});
window.addEventListener("pagehide", reset);
