import { pictureResult } from "../shared/picture-client";
import { photoWorker } from "../shared/photo-worker";
import { drawStrokePart, drawStrokes, padHeight, padWidth, type Stroke } from "./strokes";

const pad = document.querySelector<HTMLCanvasElement>("#signature-pad")!;
const context = pad.getContext("2d");
const colour = document.querySelector<HTMLSelectElement>("#signature-colour")!;
const width = document.querySelector<HTMLInputElement>("#signature-width")!;
const format = document.querySelector<HTMLSelectElement>("#signature-format")!;
const size = document.querySelector<HTMLSelectElement>("#signature-size")!;
const undo = document.querySelector<HTMLButtonElement>("#signature-undo")!;
const clear = document.querySelector<HTMLButtonElement>("#signature-clear")!;
const worker = photoWorker(() => new Worker(new URL("../../workers/signature-maker.ts", import.meta.url), { type: "module" }));
const result = pictureResult(undefined, worker);
const strokes: Stroke[] = [];
let active: { id: number; stroke: Stroke; width: number } | undefined;

function save() {
  const presetId = size.value;
  if (presetId) format.value = "jpg";
  format.options[0].disabled = Boolean(presetId);
  undo.disabled = clear.disabled = !strokes.length;
  if (!strokes.length || active) {
    result.clear();
    return;
  }
  const jpg = format.value === "jpg";
  result.schedule<Blob>("save", { strokes, jpg, presetId }, (blob) => {
    result.show("Your signature is ready.", blob, result.link(blob, jpg ? "signature.jpg" : "signature.png"));
  });
}

function addPoints(event: PointerEvent, ending = false) {
  if (!active || event.pointerId !== active.id || !context) return;
  const rect = pad.getBoundingClientRect();
  const { stroke, width } = active;
  const events = event.getCoalescedEvents?.();
  for (const point of events?.length ? events : [event]) {
    const x = Math.max(0, Math.min(padWidth, (point.clientX - rect.left) / rect.width * padWidth));
    const y = Math.max(0, Math.min(padHeight, (point.clientY - rect.top) / rect.height * padHeight));
    const previous = stroke.points.at(-1);
    if (x === previous?.x && y === previous.y) continue;
    const penWidth = event.pointerType === "pen" && point.pressure > 0
      ? width * (0.35 + 1.3 * point.pressure)
      : ending && previous ? previous.width : width;
    const index = stroke.points.push({ x, y, width: penWidth }) - 1;
    drawStrokePart(context, stroke, index);
  }
}

function finish(event: PointerEvent) {
  if (!active || event.pointerId !== active.id || !context) return;
  if (event.type === "pointerup") addPoints(event, true);
  const { stroke } = active;
  active = undefined;
  if (stroke.points.length > 1) drawStrokePart(context, stroke, stroke.points.length - 1, true);
  strokes.push(stroke);
  save();
}

function redraw() {
  active = undefined;
  context?.clearRect(0, 0, padWidth, padHeight);
  if (context) drawStrokes(context, strokes);
  save();
}

if (!context) result.showError(new Error("This browser could not open the drawing pad."));
pad.addEventListener("pointerdown", (event) => {
  if (!context || active || event.button !== 0) return;
  event.preventDefault();
  pad.setPointerCapture(event.pointerId);
  result.clear();
  active = { id: event.pointerId, width: width.valueAsNumber, stroke: { colour: colour.value, points: [] } };
  undo.disabled = clear.disabled = false;
  addPoints(event);
});
pad.addEventListener("pointermove", (event) => addPoints(event));
pad.addEventListener("pointerup", finish);
pad.addEventListener("pointercancel", finish);
pad.addEventListener("lostpointercapture", finish);
undo.addEventListener("click", () => {
  if (!active) strokes.pop();
  redraw();
});
clear.addEventListener("click", () => {
  strokes.length = 0;
  redraw();
});
format.addEventListener("change", save);
size.addEventListener("change", save);
colour.addEventListener("change", save);
width.addEventListener("input", save);
