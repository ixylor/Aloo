/// <reference lib="webworker" />

import type { TaskContext } from "../../../../packages/worker-runtime/src/index";
import { setJpegDpi } from "../lib/jpeg-pad";
import { mmToPixels, sheetDpi, type Size } from "../lib/print-sheet";
import type { SheetExport } from "../tools/shared/sheet-types";
import { loadArchive } from "./archive-engine";
import { encodeCanvas } from "./image";
import { jpegPagesToPdf } from "./pdf-engine";

export function sheetCanvas(paper: Size) {
  const canvas = new OffscreenCanvas(mmToPixels(paper.width), mmToPixels(paper.height));
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) throw new Error("This browser could not prepare the sheet.");
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.strokeStyle = "#999";
  context.lineWidth = 1;
  return context;
}

export function drawSheetTile(context: OffscreenCanvasRenderingContext2D, tile: OffscreenCanvas,
  place: { x: number; y: number }, cuttingLines: boolean) {
  const x = mmToPixels(place.x), y = mmToPixels(place.y);
  context.drawImage(tile, x, y);
  if (cuttingLines && tile.width > 1 && tile.height > 1) {
    context.strokeRect(x + 0.5, y + 0.5, tile.width - 1, tile.height - 1);
  }
}

export async function encodeSheet(canvas: OffscreenCanvas, signal: AbortSignal) {
  const jpg = await encodeCanvas(canvas, "image/jpeg", 0.95);
  const bytes = setJpegDpi(new Uint8Array(await jpg.arrayBuffer()), sheetDpi);
  signal.throwIfAborted();
  return new Blob([bytes], { type: "image/jpeg" });
}

export async function exportSheets({ paper, sheets, format, filename }: SheetExport, { signal }: TaskContext) {
  if (format === "zip") {
    const engine = await loadArchive(signal);
    const entries = sheets.map((file, index) => ({ file, path: `${filename}-${index + 1}.jpg` }));
    return (await engine.zip(entries, "store", { signal })).blob;
  }
  const width = paper.width * 7200 / 25.4, height = paper.height * 7200 / 25.4;
  const box = { pageWidth: width, pageHeight: height, x: 0, y: 0, width, height };
  return jpegPagesToPdf(sheets.map((jpeg) => ({ jpeg, box })), signal,
    "This browser made a sheet that could not be saved as PDF.");
}
