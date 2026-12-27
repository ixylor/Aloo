/// <reference lib="webworker" />

import { serveTasks, type TaskContext } from "../../../../packages/worker-runtime/src/index";
import type { CollageRequest } from "../tools/collage-maker/types";
import { cropRect } from "../tools/shared/crop-frame";
import { imagePreview, openImage, resizeCanvas, saveImageCanvas } from "./image";
import { previewPhoto, serial } from "./photo-tasks";

async function render({ width, height, colour, format, photos }: CollageRequest, { signal, progress }: TaskContext) {
  const type = format === "png" ? "image/png" : "image/jpeg";
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) throw new Error("This browser cannot prepare the collage.");
  try {
    context.fillStyle = colour;
    context.fillRect(0, 0, width, height);
    for (const [index, { file, box, position, zoom }] of photos.entries()) {
      const bitmap = await openImage(file, signal);
      try {
        const crop = cropRect(bitmap.width, bitmap.height, box, position, zoom);
        const resized = resizeCanvas(bitmap, box.width, box.height, true, crop).canvas;
        try {
          context.drawImage(resized, box.x, box.y);
        } finally {
          resized.width = resized.height = 1;
        }
      } finally {
        bitmap.close();
      }
      progress((index + 1) / (photos.length + 1));
    }
    signal.throwIfAborted();
    const preview = await imagePreview(canvas, "image/jpeg");
    signal.throwIfAborted();
    const blob = await saveImageCanvas(canvas, type);
    return { blob, preview: preview.blob };
  } finally {
    canvas.width = canvas.height = 1;
  }
}

serveTasks<{ preview: File; render: CollageRequest }>(self as unknown as DedicatedWorkerGlobalScope, {
  preview: serial(previewPhoto),
  render: serial(render),
});
