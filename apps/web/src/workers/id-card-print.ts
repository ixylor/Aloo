/// <reference lib="webworker" />

import { serveTasks, type TaskContext } from "../../../../packages/worker-runtime/src/index";
import { cardSheets, cardSize, maxCardCopies, maxCards, type Side } from "../lib/card-sheet";
import { checkPaperPixels, maxSheets, mmToPixels } from "../lib/print-sheet";
import { isWholePhoto, warp } from "../lib/warp";
import type { CardPhoto, CardRequest, PdfPagePreview, PdfPagePreviewRequest } from "../tools/id-card-print/types";
import type { SheetExport, SheetOutput } from "../tools/shared/sheet-types";
import { imagePreview, openImage } from "./image";
import { drawSheetTile, encodeSheet, exportSheets, sheetCanvas } from "./print-sheet";
import { drawTurned, previewPhoto, serial } from "./photo-tasks";

const tileWidth = mmToPixels(cardSize.width), tileHeight = mmToPixels(cardSize.height);

function canvasContext(width: number, height: number) {
  const context = new OffscreenCanvas(width, height).getContext("2d", { alpha: false });
  if (!context) throw new Error("This browser could not prepare the card photo.");
  context.fillStyle = "#fff";
  context.fillRect(0, 0, width, height);
  context.imageSmoothingQuality = "high";
  return context;
}

async function prepareSide({ file, turns, corners, pdfPage }: CardPhoto, { blackAndWhite, brighten }: CardRequest,
  signal: AbortSignal) {
  // A PNG made from a PDF page can be larger than the photo upload limit.
  const bitmap = await openImage(file, signal, pdfPage ? 100 * 1024 ** 2 : undefined).catch((error: Error) => {
    throw new Error(`${file.name}: ${error.message}`);
  });
  const width = turns % 2 ? bitmap.height : bitmap.width;
  const height = turns % 2 ? bitmap.width : bitmap.height;
  let source: OffscreenCanvasRenderingContext2D | undefined;
  let tile: OffscreenCanvasRenderingContext2D | undefined;
  try {
    try {
      tile = canvasContext(tileWidth, tileHeight);
      if (isWholePhoto(corners, width, height)) {
        const scale = Math.min(tileWidth / width, tileHeight / height);
        drawTurned(tile, bitmap, turns, tileWidth / 2, tileHeight / 2, scale);
      } else {
        source = canvasContext(width, height);
        drawTurned(source, bitmap, turns, width / 2, height / 2, 1);
      }
    } finally {
      bitmap.close();
    }
    if (source) {
      const data = warp(source.getImageData(0, 0, width, height), corners, tileWidth, tileHeight);
      const pixels = tile.createImageData(tileWidth, tileHeight);
      pixels.data.set(data);
      tile.putImageData(pixels, 0, 0);
      source.canvas.width = source.canvas.height = 1;
      source = undefined;
    }
    if (blackAndWhite || brighten) {
      const pixels = tile.getImageData(0, 0, tileWidth, tileHeight);
      const { data } = pixels;
      for (let i = 0; i < data.length; i += 4) {
        if (blackAndWhite) data[i] = data[i + 1] = data[i + 2] = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
        if (brighten) {
          for (let channel = i; channel < i + 3; channel++) {
            const value = data[channel];
            data[channel] = value + 0.0018 * value * (255 - value);
          }
        }
      }
      tile.putImageData(pixels, 0, 0);
    }
    return tile.canvas;
  } catch (error) {
    if (tile) tile.canvas.width = tile.canvas.height = 1;
    throw error;
  } finally {
    if (source) source.canvas.width = source.canvas.height = 1;
  }
}

async function render(request: CardRequest, { signal, progress }: TaskContext): Promise<SheetOutput> {
  const { cards, cuttingLines } = request;
  if (cards.length > maxCards || cards.some(({ copies }) => !Number.isInteger(copies) || copies < 1 || copies > maxCardCopies)) {
    throw new Error("Use up to 20 cards and 50 copies per card.");
  }
  checkPaperPixels(request.paper);
  const { paper, pages } = cardSheets(cards.map(({ back, copies }) => ({ back: Boolean(back), copies })), request.paper, request);
  if (!pages.length || pages.length > maxSheets) throw new Error("Choose enough copies for 1 to 20 pages.");
  const sheets: Blob[] = [];
  const tiles = new Map<Side, OffscreenCanvas>();
  let current = -1;
  function releaseTiles() {
    for (const tile of tiles.values()) tile.width = tile.height = 1;
    tiles.clear();
  }
  try {
    for (const page of pages) {
      signal.throwIfAborted();
      const context = sheetCanvas(paper);
      const { canvas } = context;
      try {
        for (const place of page) {
          signal.throwIfAborted();
          if (place.card !== current) {
            releaseTiles();
            current = place.card;
          }
          let tile = tiles.get(place.side);
          if (!tile) {
            tile = await prepareSide(cards[place.card][place.side]!, request, signal);
            tiles.set(place.side, tile);
          }
          drawSheetTile(context, tile, place, cuttingLines);
        }
        sheets.push(await encodeSheet(canvas, signal));
        progress(sheets.length / pages.length);
      } finally {
        canvas.width = canvas.height = 1;
      }
    }
  } finally {
    releaseTiles();
  }
  return { paper, sheets };
}

async function previewPdfPage({ bitmap, name }: PdfPagePreviewRequest, { signal }: TaskContext): Promise<PdfPagePreview> {
  let canvas: OffscreenCanvas | undefined;
  try {
    try {
      signal.throwIfAborted();
      canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const context = canvas.getContext("2d", { alpha: false });
      if (!context) throw new Error("This browser could not make a picture of the PDF page.");
      context.drawImage(bitmap, 0, 0);
    } finally {
      bitmap.close();
    }
    const png = await canvas.convertToBlob({ type: "image/png" });
    signal.throwIfAborted();
    return { ...await imagePreview(canvas, "image/png"), file: new File([png], name, { type: png.type }) };
  } finally {
    if (canvas) canvas.width = canvas.height = 1;
  }
}

serveTasks<{ preview: File; previewPdfPage: PdfPagePreviewRequest; render: CardRequest; export: SheetExport }>(self as unknown as DedicatedWorkerGlobalScope, {
  preview: serial(previewPhoto),
  previewPdfPage,
  render: serial(render),
  export: serial(exportSheets),
});
