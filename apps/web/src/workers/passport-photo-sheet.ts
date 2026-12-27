/// <reference lib="webworker" />

import { serveTasks, type TaskContext } from "../../../../packages/worker-runtime/src/index";
import { fillSheets, maxCopies, maxPeople, maxSheets, mmToPixels, photoSheetLayout, type Size } from "../lib/photo-sheet";
import { cropRect } from "../tools/shared/crop-frame";
import type { PersonPhoto, SheetRequest, SheetResult } from "../tools/passport-photo-sheet/types";
import type { SheetExport } from "../tools/shared/sheet-types";
import { openImage, resizeCanvas } from "./image";
import { drawSheetTile, encodeSheet, exportSheets, previewSheetPhoto, serial, sheetCanvas } from "./print-sheet";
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
      const context = sheetCanvas(paper);
      const { canvas } = context;
      try {
        for (const [index, person] of page.entries()) {
          if (!tile || current !== person) {
            if (tile) tile.width = tile.height = 1;
            tile = await preparePerson(people[person], photo, background, unchangedBackdrops, signal);
            current = person;
          }
          drawSheetTile(context, tile, places[index], cuttingLines);
        }
        sheets.push(await encodeSheet(canvas, signal));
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

serveTasks<{ preview: File; render: SheetRequest; export: SheetExport }>(self as unknown as DedicatedWorkerGlobalScope, {
  preview: serial(previewSheetPhoto),
  render: serial(render),
  export: serial(exportSheets),
});
