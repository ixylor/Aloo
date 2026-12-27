/// <reference lib="webworker" />

import { serveTasks, type TaskContext } from "../../../../packages/worker-runtime/src/index";
import { setJpegDpi } from "../lib/jpeg-pad";
import { fillSheets, maxCopies, maxPeople, maxSheets, mmToPixels, photoSheetLayout, sheetDpi, type Size } from "../lib/photo-sheet";
import { cropRect } from "../tools/shared/crop-frame";
import type { PersonPhoto, SheetExport, SheetRequest, SheetResult } from "../tools/passport-photo-sheet/types";
import { loadArchive } from "./archive-engine";
import { encodeCanvas, imagePreview, openImage, resizeCanvas } from "./image";
import { loadPdf } from "./pdf-engine";
import { replacePlainBackground } from "./photo-background";

function addCaption(context: OffscreenCanvasRenderingContext2D, { name, date }: PersonPhoto) {
  const lines = [name.trim(), date.trim()].filter(Boolean);
  if (!lines.length) return;
  const { width, height } = context.canvas;
  const strip = Math.ceil(height * (lines.length === 2 ? 0.18 : 0.11));
  const lineHeight = strip / lines.length;
  context.fillStyle = "#fff";
  context.fillRect(0, height - strip, width, strip);
  context.fillStyle = "#000";
  context.textAlign = "center";
  context.textBaseline = "middle";
  const maxWidth = width * 0.92;
  for (const [index, line] of lines.entries()) {
    const fontSize = Math.max(1, lineHeight * 0.76);
    context.font = `${fontSize}px sans-serif`;
    const fitted = fontSize * maxWidth / context.measureText(line).width;
    context.font = `${Math.max(1, Math.min(fontSize, fitted))}px sans-serif`;
    context.fillText(line, width / 2, height - strip + (index + 0.5) * lineHeight, maxWidth);
  }
}

async function preparePerson(person: PersonPhoto, photo: Size, background: SheetRequest["background"],
  unchangedBackdrops: string[], signal: AbortSignal) {
  const bitmap = await openImage(person.file, signal);
  try {
    const width = mmToPixels(photo.width), height = mmToPixels(photo.height);
    const crop = cropRect(bitmap.width, bitmap.height, photo, person.position, person.zoom);
    const context = resizeCanvas(bitmap, width, height, false, crop);
    const canvas = context.canvas;
    try {
      if (background !== "keep") {
        const pixels = context.getImageData(0, 0, width, height);
        const target = background === "white" ? [255, 255, 255] as const : [205, 230, 250] as const;
        if (replacePlainBackground(pixels, target)) context.putImageData(pixels, 0, 0);
        else unchangedBackdrops.push(person.file.name);
      }
      addCaption(context, person);
      return canvas;
    } catch (error) {
      canvas.width = canvas.height = 1;
      throw error;
    }
  } finally {
    bitmap.close();
  }
}

async function render(request: SheetRequest, { signal, progress }: TaskContext): Promise<SheetResult> {
  const { people, counts, photo, background, cuttingLines } = request;
  if (people.length > maxPeople || people.length !== counts.length ||
      counts.some((n) => !Number.isInteger(n) || n < 0 || n > maxCopies)) {
    throw new Error("Use up to 20 people and 200 copies per person.");
  }
  const { paper, places, capacity } = photoSheetLayout(request.paper, photo, request);
  if (!capacity) throw new Error("This photo size does not fit on this paper.");
  const pages = fillSheets(counts, capacity);
  if (!pages.length || pages.length > maxSheets) throw new Error("Choose enough copies for 1 to 20 sheets.");
  const sheets: Blob[] = [];
  const unchangedBackdrops: string[] = [];
  // People appear in order across the sheets. Keep just the current crop, even across a page break.
  let current = -1;
  let tile: OffscreenCanvas | undefined;
  try {
    for (const page of pages) {
      signal.throwIfAborted();
      const canvas = new OffscreenCanvas(mmToPixels(paper.width), mmToPixels(paper.height));
      try {
        const context = canvas.getContext("2d", { alpha: false });
        if (!context) throw new Error("This browser could not prepare the sheet.");
        context.fillStyle = "#fff";
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.strokeStyle = "#999";
        context.lineWidth = 1;
        for (const [index, person] of page.entries()) {
          if (!tile || current !== person) {
            if (tile) tile.width = tile.height = 1;
            tile = await preparePerson(people[person], photo, background, unchangedBackdrops, signal);
            current = person;
          }
          const x = mmToPixels(places[index].x), y = mmToPixels(places[index].y);
          context.drawImage(tile, x, y);
          if (cuttingLines && tile.width > 1 && tile.height > 1) {
            context.strokeRect(x + 0.5, y + 0.5, tile.width - 1, tile.height - 1);
          }
        }
        const jpg = await encodeCanvas(canvas, "image/jpeg", 0.95);
        const bytes = setJpegDpi(new Uint8Array(await jpg.arrayBuffer()), sheetDpi);
        signal.throwIfAborted();
        sheets.push(new Blob([bytes], { type: "image/jpeg" }));
        progress(sheets.length / pages.length);
      } finally {
        canvas.width = canvas.height = 1;
      }
    }
  } finally {
    if (tile) tile.width = tile.height = 1;
  }
  return { paper, sheets, unchangedBackdrops };
}

async function exportSheets({ paper, sheets, format }: SheetExport, { signal }: TaskContext) {
  if (format === "zip") {
    const engine = await loadArchive(signal);
    const entries = sheets.map((file, index) => ({ file, path: `photo-sheet-${index + 1}.jpg` }));
    return (await engine.zip(entries, "store", { signal })).blob;
  }
  const engine = await loadPdf(signal);
  signal.throwIfAborted();
  const pdf = engine.createDocument();
  const width = paper.width * 7200 / 25.4, height = paper.height * 7200 / 25.4;
  for (const sheet of sheets) {
    const info = await engine.readJpeg(sheet);
    signal.throwIfAborted();
    if (typeof info === "number") throw new Error("This browser made a sheet that could not be saved as PDF.");
    pdf.addJpeg(sheet, info, { pageWidth: width, pageHeight: height, x: 0, y: 0, width, height });
  }
  return pdf.finish();
}

// A cancelled decode or encode may still be finishing when the next request arrives.
let previous: Promise<unknown> = Promise.resolve();
function serial<P, R>(task: (payload: P, context: TaskContext) => Promise<R>) {
  return (payload: P, context: TaskContext) => {
    const next = previous.then(() => {
      context.signal.throwIfAborted();
      return task(payload, context);
    });
    previous = next.catch(() => {});
    return next;
  };
}

serveTasks<{ preview: File; render: SheetRequest; export: SheetExport }>(self as unknown as DedicatedWorkerGlobalScope, {
  preview: serial(async (file: File, { signal }) => {
    const bitmap = await openImage(file, signal);
    try {
      return await imagePreview(bitmap, "image/png");
    } finally {
      bitmap.close();
    }
  }),
  render: serial(render),
  export: serial(exportSheets),
});
