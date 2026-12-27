import type { TaskContext } from "../../../../packages/worker-runtime/src/index";
import { markPlaces, type MarkOptions } from "../lib/watermark";
import { drawImagePreview, editedImageFormat, openEditableImage, saveEditedCanvas } from "./image";

export type WatermarkSettings = MarkOptions & { strength: number } & (
  { kind: "text"; text: string; colour: string } | { kind: "picture"; picture: File }
);
export type WatermarkRequest = { file: File; settings: WatermarkSettings };

type Dimensions = { width: number; height: number };
let previewSource: { canvas: OffscreenCanvas; photo: Dimensions } | undefined;

export async function openWatermarkPreview(file: File, { signal }: TaskContext) {
  const { bitmap } = await openEditableImage(file, signal);
  const photo = { width: bitmap.width, height: bitmap.height };
  let canvas: OffscreenCanvas;
  try {
    ({ canvas } = drawImagePreview(bitmap, "image/png", { maxWidth: 800, maxHeight: 800 }));
  } finally {
    bitmap.close();
  }
  try {
    const blob = await canvas.convertToBlob({ type: "image/png" });
    signal.throwIfAborted();
    if (previewSource) previewSource.canvas.width = previewSource.canvas.height = 1;
    previewSource = { canvas, photo };
    return blob;
  } finally {
    if (previewSource?.canvas !== canvas) canvas.width = canvas.height = 1;
  }
}

function paintPlaces(context: OffscreenCanvasRenderingContext2D, mark: OffscreenCanvas | ImageBitmap,
  places: ReturnType<typeof markPlaces>, strength: number) {
  context.globalAlpha = strength / 100;
  for (const { x, y, width, height, angle } of places) {
    context.save();
    context.translate(x, y);
    context.rotate(angle * Math.PI / 180);
    context.drawImage(mark, -width / 2, -height / 2, width, height);
    context.restore();
  }
}

async function paintWatermark(context: OffscreenCanvasRenderingContext2D, photo: Dimensions,
  settings: WatermarkSettings, signal: AbortSignal) {
  const scaleX = context.canvas.width / photo.width, scaleY = context.canvas.height / photo.height;
  context.setTransform(scaleX, 0, 0, scaleY, 0, 0);
  context.imageSmoothingQuality = "high";
  const resolution = Math.max(scaleX, scaleY);

  if (settings.kind === "picture") {
    const { bitmap } = await openEditableImage(settings.picture, signal);
    let resized: OffscreenCanvas | undefined;
    try {
      const places = markPlaces(photo, bitmap.width / bitmap.height, settings);
      const maxWidth = Math.ceil(places[0].width * resolution);
      const maxHeight = Math.ceil(places[0].height * resolution);
      if (bitmap.width > maxWidth || bitmap.height > maxHeight) {
        ({ canvas: resized } = drawImagePreview(bitmap, "image/png", { maxWidth, maxHeight }));
        bitmap.close();
      }
      paintPlaces(context, resized ?? bitmap, places, settings.strength);
    } finally {
      bitmap.close();
      if (resized) resized.width = resized.height = 1;
    }
    return;
  }

  const font = "700 128px system-ui, sans-serif";
  context.font = font;
  context.textAlign = "left";
  const metrics = context.measureText(settings.text);
  const outlined = settings.colour.toLowerCase() === "#ffffff";
  const padding = outlined ? 8 : 2;
  const textWidth = Math.max(1, metrics.actualBoundingBoxLeft + metrics.actualBoundingBoxRight) + padding * 2;
  const textHeight = Math.max(1, metrics.actualBoundingBoxAscent + metrics.actualBoundingBoxDescent) + padding * 2;
  const places = markPlaces(photo, textWidth / textHeight, settings);
  const targetWidth = places[0].width * resolution;
  // Keep the temporary text image small even for unusually wide or tall photos.
  const scale = Math.min(targetWidth / textWidth, 8192 / Math.max(textWidth, textHeight));
  const mark = new OffscreenCanvas(Math.ceil(textWidth * scale), Math.ceil(textHeight * scale));
  try {
    const ink = mark.getContext("2d");
    if (!ink) throw new Error("This browser cannot prepare the watermark.");
    ink.scale(scale, scale);
    ink.font = font;
    ink.textAlign = "left";
    ink.lineJoin = "round";
    const x = padding + metrics.actualBoundingBoxLeft, y = padding + metrics.actualBoundingBoxAscent;
    if (outlined) {
      ink.lineWidth = 6;
      ink.strokeStyle = "rgba(0, 0, 0, .7)";
      ink.shadowColor = "rgba(0, 0, 0, .45)";
      ink.shadowBlur = 3 * scale;
      ink.strokeText(settings.text, x, y);
      ink.shadowBlur = 0;
    }
    ink.fillStyle = settings.colour;
    ink.fillText(settings.text, x, y);
    paintPlaces(context, mark, places, settings.strength);
  } finally {
    mark.width = mark.height = 1;
  }
}

export async function previewWatermark(settings: WatermarkSettings, { signal }: TaskContext) {
  if (!previewSource) throw new Error("This photo could not be previewed.");
  const { canvas: original, photo } = previewSource;
  const canvas = new OffscreenCanvas(original.width, original.height);
  try {
    const context = canvas.getContext("2d");
    if (!context) throw new Error("This browser cannot prepare the preview.");
    context.drawImage(original, 0, 0);
    await paintWatermark(context, photo, settings, signal);
    return await canvas.convertToBlob({ type: "image/png" });
  } finally {
    canvas.width = canvas.height = 1;
  }
}

export async function saveWatermark({ file, settings }: WatermarkRequest, { signal }: TaskContext) {
  const { bitmap, type } = await openEditableImage(file, signal);
  const photo = { width: bitmap.width, height: bitmap.height };
  const { output, extension } = editedImageFormat(type);
  let canvas: OffscreenCanvas | undefined;
  try {
    canvas = new OffscreenCanvas(photo.width, photo.height);
    const context = canvas.getContext("2d", { alpha: output !== "image/jpeg" });
    if (!context) throw new Error("This browser cannot prepare an image of this size.");
    context.drawImage(bitmap, 0, 0);
    bitmap.close();
    await paintWatermark(context, photo, settings, signal);
    signal.throwIfAborted();
    return { blob: await saveEditedCanvas(canvas, output), extension };
  } finally {
    bitmap.close();
    if (canvas) canvas.width = canvas.height = 1;
  }
}
