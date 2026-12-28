// The place to draw a signature. Loaded the first time someone presses Draw.
import { drawStrokePart, drawStrokes, type Stroke } from "../signature-maker/strokes";

const $ = <T extends HTMLElement>(id: string) => document.querySelector<T>(`#${id}`)!;
const pad = $<HTMLCanvasElement>("sign-pad");
const ink = $<HTMLSelectElement>("sign-ink");
const undo = $<HTMLButtonElement>("sign-undo");
const clear = $<HTMLButtonElement>("sign-clear");
const put = $<HTMLButtonElement>("sign-put");
const context = pad.getContext("2d");
const strokes: Stroke[] = [];
let active: { id: number; stroke: Stroke } | undefined;
let busy = () => false;
let send: (strokes: Stroke[]) => void;

function update() {
  put.disabled = !strokes.length || Boolean(active) || busy();
  undo.disabled = clear.disabled = !strokes.length || Boolean(active);
}

function redraw() {
  context?.clearRect(0, 0, pad.width, pad.height);
  if (context) drawStrokes(context, strokes);
  update();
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
    drawStrokePart(context, stroke, stroke.points.length - 1);
  }
}

function finish(event: PointerEvent) {
  if (!context || active?.id !== event.pointerId) return;
  if (event.type === "pointerup") trace(event);
  const { stroke } = active;
  if (stroke.points.length > 1) drawStrokePart(context, stroke, stroke.points.length - 1, true);
  strokes.push(stroke);
  active = undefined;
  update();
}

pad.addEventListener("pointerdown", (event) => {
  if (!context || active || event.button !== 0 || busy()) return;
  event.preventDefault();
  pad.setPointerCapture(event.pointerId);
  active = { id: event.pointerId, stroke: { colour: ink.value, points: [] } };
  trace(event);
  update();
});
pad.addEventListener("pointermove", trace);
for (const event of ["pointerup", "pointercancel", "lostpointercapture"] as const) pad.addEventListener(event, finish);
undo.addEventListener("click", () => { strokes.pop(); redraw(); });
clear.addEventListener("click", () => { strokes.length = 0; redraw(); });
put.addEventListener("click", () => { send([...strokes]); put.disabled = true; });

export function openPad(dialog: HTMLDialogElement, isBusy: typeof busy, onPut: typeof send) {
  if (!context) throw new Error("No drawing");
  busy = isBusy;
  send = onPut;
  dialog.onclose = () => { active = undefined; strokes.length = 0; redraw(); };
  if (!dialog.open) dialog.showModal();
}
