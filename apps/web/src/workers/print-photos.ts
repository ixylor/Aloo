/// <reference lib="webworker" />

import { serveTasks, type TaskContext } from "../../../../packages/worker-runtime/src/index";
import { photoScale, type PhotoPlace } from "../lib/print-photos";
import { sheetDpi } from "../lib/print-sheet";
import { planPrintPhotos, type PrintRequest } from "../tools/print-photos/types";
import type { SheetExport, SheetOutput } from "../tools/shared/sheet-types";
import { openImage } from "./image";
import { previewPhoto, serial } from "./photo-tasks";
import { encodeSheet, exportSheets, sheetCanvas } from "./print-sheet";

function drawPhoto(context: OffscreenCanvasRenderingContext2D, bitmap: ImageBitmap, place: PhotoPlace) {
  const { crop, turned, x, y, width, height } = place;
  const box = turned ? { width: height, height: width } : place;
  const scale = photoScale(crop, box);
  const drawWidth = crop.width * scale * sheetDpi / 25.4;
  const drawHeight = crop.height * scale * sheetDpi / 25.4;
  context.save();
  context.translate((x + width / 2) * sheetDpi / 25.4, (y + height / 2) * sheetDpi / 25.4);
  if (turned) context.rotate(Math.PI / 2);
  context.drawImage(bitmap, crop.x, crop.y, crop.width, crop.height,
    -drawWidth / 2, -drawHeight / 2, drawWidth, drawHeight);
  context.restore();
}

async function render(request: PrintRequest, { signal, progress }: TaskContext): Promise<SheetOutput> {
  const { paper, pages } = planPrintPhotos(request);
  const sheets: Blob[] = [];
  let current = -1;
  let bitmap: ImageBitmap | undefined;
  try {
    for (const [pageIndex, page] of pages.entries()) {
      signal.throwIfAborted();
      const context = sheetCanvas(paper);
      const { canvas } = context;
      try {
        context.imageSmoothingQuality = "high";
        for (const place of page) {
          signal.throwIfAborted();
          if (!bitmap || current !== place.photo) {
            bitmap?.close();
            bitmap = undefined;
            current = place.photo;
            bitmap = await openImage(request.photos[current].file, signal);
          }
          drawPhoto(context, bitmap, place);
        }
        if (request.monochrome) {
          // Blending with grey removes the colour in every browser; canvas filters are missing in Safari.
          context.globalCompositeOperation = "saturation";
          context.fillStyle = "#808080";
          context.fillRect(0, 0, canvas.width, canvas.height);
        }
        if (pages[pageIndex + 1]?.[0].photo !== current) {
          bitmap?.close();
          bitmap = undefined;
        }
        sheets.push(await encodeSheet(canvas, signal));
        progress(sheets.length / pages.length);
      } finally {
        canvas.width = canvas.height = 1;
      }
    }
  } finally {
    bitmap?.close();
  }
  return { paper, sheets };
}

serveTasks<{ preview: File; render: PrintRequest; export: SheetExport }>(self as unknown as DedicatedWorkerGlobalScope, {
  preview: serial(previewPhoto),
  render: serial(render),
  export: serial(exportSheets),
});
