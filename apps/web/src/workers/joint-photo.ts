/// <reference lib="webworker" />

import { serveTasks, type TaskContext } from "../../../../packages/worker-runtime/src/index";
import { jointBoxes, jointLimits, type JointPhoto, type JointRequest } from "../tools/joint-photo/settings";
import { cropRect, type CropRect } from "../tools/shared/crop-frame";
import { encodeFormJpeg } from "./form-jpeg";
import { openImage, resizeCanvas } from "./image";
import { whitenSignaturePaper } from "./photo-background";
import { addCaption } from "./photo-caption";
import { previewPhoto, serial } from "./photo-tasks";

async function drawPicture(context: OffscreenCanvasRenderingContext2D, photo: JointPhoto, box: CropRect,
  signature: boolean, signal: AbortSignal) {
  const bitmap = await openImage(photo.file, signal);
  try {
    const scale = Math.min(box.width / bitmap.width, box.height / bitmap.height);
    const width = signature ? Math.max(1, Math.round(bitmap.width * scale)) : box.width;
    const height = signature ? Math.max(1, Math.round(bitmap.height * scale)) : box.height;
    const crop = signature ? undefined : cropRect(bitmap.width, bitmap.height, box, photo.position, photo.zoom);
    const tile = resizeCanvas(bitmap, width, height, false, crop);
    try {
      if (signature) {
        const pixels = tile.getImageData(0, 0, width, height);
        if (whitenSignaturePaper(pixels)) tile.putImageData(pixels, 0, 0);
      }
      context.drawImage(tile.canvas, box.x + Math.floor((box.width - width) / 2),
        box.y + Math.floor((box.height - height) / 2));
    } finally {
      tile.canvas.width = tile.canvas.height = 1;
    }
  } finally {
    bitmap.close();
  }
}

async function render(request: JointRequest, task: TaskContext) {
  const { signal } = task;
  const limits = jointLimits(request);
  const { first, second, caption } = jointBoxes(request);
  const canvas = new OffscreenCanvas(request.width, request.height);
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) throw new Error("This browser could not prepare the photo.");
  try {
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    await drawPicture(context, request.first, first, false, signal);
    if (second && request.second) {
      await drawPicture(context, request.second, second, request.kind === "signature", signal);
    }
    if (caption) addCaption(context, request, caption);
    const { blob, hitTarget } = await encodeFormJpeg(canvas, limits, task);
    if (!hitTarget) {
      throw new Error("The JPG could not fit the file size range at these dimensions. Try a smaller width or height.");
    }
    return blob;
  } finally {
    canvas.width = canvas.height = 1;
  }
}

serveTasks<{ preview: File; render: JointRequest }>(self as unknown as DedicatedWorkerGlobalScope, {
  preview: serial(previewPhoto),
  render: serial(render),
});
