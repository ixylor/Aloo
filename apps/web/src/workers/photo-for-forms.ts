import type { TaskContext } from "../../../../packages/worker-runtime/src/index";
import { photoLimits, type PhotoPreview, type PhotoRequest, type PhotoResult } from "../tools/photo-for-forms/settings";
import { cropRect } from "../tools/shared/crop-frame";
import { imagePreview, openImage, resizeCanvas } from "./image";
import { encodeFormJpeg } from "./form-jpeg";
import { whitenBackground } from "./photo-background";

let photo: ImageBitmap | undefined;
let opening = 0;

export async function openPhoto(file: File, { signal }: TaskContext): Promise<PhotoPreview> {
  const request = ++opening;
  photo?.close();
  photo = undefined;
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

export async function preparePhoto(request: PhotoRequest, { signal, progress }: TaskContext): Promise<PhotoResult> {
  if (!photo) throw new Error("Choose the photo again.");
  const { minBytes, targetBytes } = photoLimits(request.settings);
  const { settings, position } = request;
  const crop = cropRect(photo.width, photo.height, settings, position);
  const context = resizeCanvas(photo, settings.width, settings.height, false, crop);
  if (request.white) {
    const pixels = context.getImageData(0, 0, request.settings.width, request.settings.height);
    whitenBackground(pixels);
    context.putImageData(pixels, 0, 0);
  }

  return encodeFormJpeg(context.canvas, { minBytes, targetBytes }, { signal, progress });
}
