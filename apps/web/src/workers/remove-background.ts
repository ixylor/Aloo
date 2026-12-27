/// <reference lib="webworker" />

import { serveTasks, type TaskContext } from "../../../../packages/worker-runtime/src/index";
import type { MaskSession, Rect } from "../../../../engines/mask/js/mask";
import { createHistory } from "../lib/edit-history";
import { personFilesReady } from "../lib/person-download";
import {
  coverRect, parseColour, previewSize,
  type FindRequest, type OpenResult, type PaintRequest, type Patch, type SaveRequest, type ViewResult,
} from "../tools/remove-background/settings";
import { decodeImage, encodeCanvas } from "./image";
import { loadMask } from "./mask-engine";
import { maskSources } from "./mask-sources";

const worker = self as unknown as DedicatedWorkerGlobalScope;
// Matches `edit` in engines/mask/js/mask.ts; kept here so the wrapper loads only on first use.
const brushValue = { keep: 1, erase: 2 } as const;

type Step =
  | { kind: "edits"; rect: Rect; data: Uint8Array; bytes: number }
  | { kind: "offset"; before: number; after: number; bytes: number };

let session: MaskSession | undefined;
let preview = { width: 1, height: 1 };
let settings: FindRequest = { source: "plain", tolerance: 20, smooth: true };
let offset = 0;
let found = 0;
let backdrop: ImageBitmap | undefined;
const history = createHistory<Step>({ steps: 30, bytes: 64 * 1024 * 1024 });
// The brush stroke being painted: the area it has touched and the edits there before it began.
let stroke: { rect: Rect; data: Uint8Array } | undefined;

function current() {
  if (!session) throw new Error("Choose the photo again.");
  return session;
}

function view(context: TaskContext): ViewResult {
  const open = current();
  const { pixels } = open.preview(preview.width, preview.height);
  const image = new ImageData(pixels, preview.width, preview.height);
  context.transfer(image.data.buffer);
  return { found, coverage: open.coverage(), preview: image, canUndo: history.canUndo, canRedo: history.canRedo };
}

function union(a: Rect, b: Rect): Rect {
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return {
    x, y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y,
  };
}

/** The part of the preview that shows the full-size rectangle `rect`. */
function previewRect(rect: Rect, width: number, height: number): Rect {
  const x = Math.floor(rect.x * preview.width / width);
  const y = Math.floor(rect.y * preview.height / height);
  const right = Math.min(preview.width, Math.ceil((rect.x + rect.width) * preview.width / width) + 1);
  const bottom = Math.min(preview.height, Math.ceil((rect.y + rect.height) * preview.height / height) + 1);
  return { x, y, width: Math.max(1, right - x), height: Math.max(1, bottom - y) };
}

function patch(rect: Rect, context: TaskContext): Patch {
  const open = current();
  const { rect: area, pixels } = open.preview(preview.width, preview.height, previewRect(rect, open.width, open.height));
  const image = new ImageData(pixels, area.width, area.height);
  context.transfer(image.data.buffer);
  return { x: area.x, y: area.y, pixels: image };
}

/** Swaps the stored edits of a step with the ones in the photo, which undoes or redoes it. */
function swapEdits(step: Extract<Step, { kind: "edits" }>) {
  const open = current();
  const now = open.readEdits(step.rect);
  open.writeEdits(step.rect, step.data);
  step.data = now;
}

async function refine() {
  current().refine({ smooth: settings.smooth, offset });
}

serveTasks<{
  open: File; find: FindRequest; refine: { smooth: boolean }; paint: PaintRequest;
  endStroke: undefined; undo: undefined; redo: undefined; grow: { pixels: number };
  backdrop: File; save: SaveRequest; personFilesReady: undefined;
}>(worker, {
  personFilesReady,
  async open(file, context) {
    const { signal } = context;
    session?.close();
    session = undefined;
    history.clear();
    stroke = undefined;
    offset = 0;
    found = 0;
    const engine = await loadMask(signal);
    const { bitmap } = await decodeImage(file, signal);
    let canvas: OffscreenCanvas | undefined;
    try {
      const { width, height } = bitmap;
      canvas = new OffscreenCanvas(width, height);
      const draw = canvas.getContext("2d", { willReadFrequently: true });
      if (!draw) throw new Error("This browser cannot prepare the photo. Try another browser.");
      draw.drawImage(bitmap, 0, 0);
      let pixels: ImageData | undefined = draw.getImageData(0, 0, width, height);
      signal.throwIfAborted();
      session = engine.openSession(pixels.data, width, height);
      pixels = undefined;
      preview = previewSize(width, height);
      const original = session.preview(preview.width, preview.height, undefined, true).pixels;
      const image = new ImageData(original, preview.width, preview.height);
      context.transfer(image.data.buffer);
      return {
        width, height, previewWidth: preview.width, previewHeight: preview.height, original: image,
      } satisfies OpenResult;
    } finally {
      bitmap.close();
      if (canvas) canvas.width = canvas.height = 1;
    }
  },

  async find(request, context) {
    const open = current();
    const source = maskSources[request.source];
    if (!source) throw new Error("This way of finding the background is not ready yet.");
    settings = request;
    found = await source(open, request, context.signal, (value) => context.progress(value));
    await refine();
    const result = view(context);
    if (request.source === "people") {
      const run = (await import("./person-finder")).lastRun;
      if (run) Object.assign(result, { engine: run.engine, seconds: run.seconds });
    }
    return result;
  },

  async refine({ smooth }, context) {
    settings = { ...settings, smooth };
    await refine();
    return view(context);
  },

  paint({ points, radius, mode, start }, context) {
    const open = current();
    if (start) stroke = undefined;
    let changed: Rect | undefined;
    for (let i = 0; i + 1 < points.length; i += 2) {
      const [x0, y0] = i >= 2 ? [points[i - 2], points[i - 1]] : [points[i], points[i + 1]];
      const [x1, y1] = [points[i], points[i + 1]];
      const left = Math.floor(Math.min(x0, x1) - radius), top = Math.floor(Math.min(y0, y1) - radius);
      const area = {
        x: Math.max(0, left), y: Math.max(0, top),
        width: Math.min(open.width, Math.ceil(Math.max(x0, x1) + radius) + 1) - Math.max(0, left),
        height: Math.min(open.height, Math.ceil(Math.max(y0, y1) + radius) + 1) - Math.max(0, top),
      };
      if (area.width < 1 || area.height < 1) continue;
      // Keep the edits from before this stroke for every area it reaches.
      if (!stroke) {
        stroke = { rect: area, data: open.readEdits(area) };
      } else {
        const grown = union(stroke.rect, area);
        if (grown.width !== stroke.rect.width || grown.height !== stroke.rect.height) {
          const data = open.readEdits(grown);
          const old = stroke.rect;
          for (let row = 0; row < old.height; row++) {
            data.set(stroke.data.subarray(row * old.width, (row + 1) * old.width),
              (old.y - grown.y + row) * grown.width + old.x - grown.x);
          }
          stroke = { rect: grown, data };
        }
      }
      open.paint(x0, y0, x1, y1, radius, brushValue[mode]);
      changed = changed ? union(changed, area) : area;
    }
    return changed ? patch(changed, context) : null;
  },

  endStroke() {
    if (stroke) history.push({ kind: "edits", rect: stroke.rect, data: stroke.data, bytes: stroke.data.length });
    stroke = undefined;
    return { canUndo: history.canUndo, canRedo: history.canRedo };
  },

  async undo(_, context) {
    const step = history.undo();
    if (step?.kind === "edits") swapEdits(step);
    if (step?.kind === "offset") {
      offset = step.before;
      await refine();
    }
    return view(context);
  },

  async redo(_, context) {
    const step = history.redo();
    if (step?.kind === "edits") swapEdits(step);
    if (step?.kind === "offset") {
      offset = step.after;
      await refine();
    }
    return view(context);
  },

  async grow({ pixels }, context) {
    const open = current();
    const step = Math.max(1, Math.round(Math.max(open.width, open.height) / 800));
    const next = Math.max(-64, Math.min(64, offset + Math.sign(pixels) * step));
    if (next !== offset) {
      history.push({ kind: "offset", before: offset, after: next, bytes: 16 });
      offset = next;
      await refine();
    }
    return view(context);
  },

  async backdrop(file, context) {
    backdrop?.close();
    backdrop = undefined;
    const { bitmap } = await decodeImage(file, context.signal);
    try {
      const canvas = new OffscreenCanvas(preview.width, preview.height);
      const draw = canvas.getContext("2d");
      if (!draw) throw new Error("This browser cannot prepare the picture. Try another browser.");
      const place = coverRect(bitmap.width, bitmap.height, preview.width, preview.height);
      draw.imageSmoothingQuality = "high";
      draw.drawImage(bitmap, place.x, place.y, place.width, place.height);
      backdrop = bitmap;
      const small = canvas.transferToImageBitmap();
      context.transfer(small);
      return small;
    } catch (error) {
      bitmap.close();
      throw error;
    }
  },

  async save({ fill, colour }, { signal }) {
    const open = current();
    const { width, height } = open;
    const canvas = new OffscreenCanvas(width, height);
    try {
      const draw = canvas.getContext("2d");
      if (!draw) throw new Error("This browser cannot prepare an image of this size.");
      const rows = Math.max(1, Math.floor((4 * 1024 * 1024) / (width * 4)));
      for (let row = 0; row < height; row += rows) {
        const count = Math.min(rows, height - row);
        draw.putImageData(new ImageData(open.compose(row, count), width, count), 0, row);
      }
      signal.throwIfAborted();
      if (fill === "transparent") return await encodeCanvas(canvas, "image/png", 1);

      // Put the new background behind the cut-out.
      draw.globalCompositeOperation = "destination-over";
      if (fill === "image") {
        if (!backdrop) throw new Error("Choose a background picture first.");
        const place = coverRect(backdrop.width, backdrop.height, width, height);
        draw.imageSmoothingQuality = "high";
        draw.drawImage(backdrop, place.x, place.y, place.width, place.height);
      } else {
        const rgb = fill === "white" ? [255, 255, 255] : parseColour(colour);
        if (!rgb) throw new Error("Choose a background colour.");
        draw.fillStyle = `rgb(${rgb.join(" ")})`;
        draw.fillRect(0, 0, width, height);
      }
      // A photo without see-through parts is much smaller as a JPG.
      draw.globalCompositeOperation = "destination-over";
      draw.fillStyle = "#fff";
      draw.fillRect(0, 0, width, height);
      return await encodeCanvas(canvas, "image/jpeg", 0.92);
    } finally {
      canvas.width = canvas.height = 1;
    }
  },
});
