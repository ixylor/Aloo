/// <reference lib="webworker" />

import { serveTasks, type TaskContext } from "../../../../packages/worker-runtime/src/index";
import { photoLimits, type PhotoPreview, type PhotoRequest, type PhotoResult } from "../tools/photo-for-forms/settings";
import { cropRect } from "../tools/shared/crop-frame";
import { imagePreview, openImage, resizeCanvas } from "./image";
import { encodeFormJpeg } from "./form-jpeg";
import { whitenSignaturePaper } from "./photo-background";
import { personFilesReady } from "../lib/person-download";
import { serial } from "./photo-tasks";
import type { PersonMask } from "./photo-cutout";

let photo: ImageBitmap | undefined;
let person: PersonMask | undefined;
let opening = 0;

async function openPhoto(file: File, { signal }: TaskContext): Promise<PhotoPreview> {
  const request = ++opening;
  photo?.close();
  photo = undefined;
  person = undefined;
  const bitmap = await openImage(file, signal);
  try {
    const preview = await imagePreview(bitmap, "image/jpeg");
    signal.throwIfAborted();
    if (request !== opening) throw new Error("Choose the photo again.");
    photo = bitmap;
    return preview;
  } finally {
    if (photo !== bitmap) bitmap.close();
  }
}

async function preparePhoto(request: PhotoRequest, { signal, progress }: TaskContext): Promise<PhotoResult> {
  if (!photo) throw new Error("Choose the photo again.");
  const { minBytes, targetBytes } = photoLimits(request.settings);
  const { settings, position } = request;
  const crop = cropRect(photo.width, photo.height, settings, position);
  const context = resizeCanvas(photo, settings.width, settings.height, false, crop);
  const bitmap = photo;
  let background: PhotoResult["background"];
  try {
    if (request.white && request.signature) {
      const pixels = context.getImageData(0, 0, settings.width, settings.height);
      if (whitenSignaturePaper(pixels)) context.putImageData(pixels, 0, 0);
    } else if (request.white) {
      try {
        const { paintPhotoBackground, white } = await import("./photo-cutout");
        if (!await paintPhotoBackground(context, white, crop, bitmap, person, signal)) background = "busy";
      } catch {
        signal.throwIfAborted();
        background = "error";
      }
    }
    return { ...await encodeFormJpeg(context.canvas, { minBytes, targetBytes, dpi: request.dpi }, { signal, progress }), background };
  } finally {
    context.canvas.width = context.canvas.height = 1;
  }
}

async function checkBackground(request: PhotoRequest, { signal }: TaskContext): Promise<PhotoResult["background"]> {
  if (!photo) return;
  const bitmap = photo;
  const crop = cropRect(bitmap.width, bitmap.height, request.settings, request.position);
  const scale = Math.min(1, 360 / Math.max(request.settings.width, request.settings.height));
  const draw = resizeCanvas(bitmap, Math.max(1, Math.round(request.settings.width * scale)),
    Math.max(1, Math.round(request.settings.height * scale)), false, crop);
  try {
    const { paintPhotoBackground, white } = await import("./photo-cutout");
    return await paintPhotoBackground(draw, white, crop, bitmap, person, signal) ? undefined : "busy";
  } finally {
    draw.canvas.width = draw.canvas.height = 1;
  }
}

async function findPerson(_: undefined, { signal, progress }: TaskContext) {
  if (!photo) throw new Error("Choose the photo again.");
  if (person) return;
  const bitmap = photo;
  const { findPhotoPerson } = await import("./photo-cutout");
  signal.throwIfAborted();
  const result = await findPhotoPerson(bitmap, signal, progress);
  if ("unavailable" in result) throw new Error(result.unavailable);
  if (photo === bitmap) person = result.person;
}

serveTasks<{ openPhoto: File; preparePhoto: PhotoRequest; checkBackground: PhotoRequest; findPerson: undefined; personFilesReady: undefined }>(
  self as unknown as DedicatedWorkerGlobalScope, {
    openPhoto, preparePhoto, checkBackground, findPerson: serial(findPerson), personFilesReady,
  },
);
