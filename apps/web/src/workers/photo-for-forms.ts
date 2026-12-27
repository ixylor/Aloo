import type { TaskContext } from "../../../../packages/worker-runtime/src/index";
import { padJpegToMinBytes, setJpegDpi } from "../lib/jpeg-pad";
import { compressToTarget } from "../lib/target-size";
import { photoLimits, type PhotoPreview, type PhotoRequest, type PhotoResult } from "../tools/photo-for-forms/settings";
import { cropRect } from "../tools/shared/crop-frame";
import { encodeCanvas, imagePreview, openImage, resizeCanvas } from "./image";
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

  let attempts = 0;
  let paddable: { blob: Blob; quality: number } | undefined;
  const result = await compressToTarget(async (quality) => {
    signal.throwIfAborted();
    const encoded = await encodeCanvas(context.canvas as OffscreenCanvas, "image/jpeg", quality);
    const bytes = setJpegDpi(new Uint8Array(await encoded.arrayBuffer()), 300);
    const blob = new Blob([bytes], { type: "image/jpeg" });
    // A JPEG comment needs four bytes, even when the shortfall is smaller.
    if (blob.size < minBytes && Math.max(minBytes, blob.size + 4) <= targetBytes &&
        (!paddable || quality > paddable.quality)) {
      paddable = { blob, quality };
    }
    progress(Math.min(95, ++attempts * 8));
    return blob;
  }, { minBytes, targetBytes, allowDownscale: false });

  signal.throwIfAborted();
  if (result.hitTarget) return { blob: result.blob, hitTarget: true, padded: false };
  if (!paddable) return { blob: result.blob, hitTarget: false, padded: false };
  const bytes = padJpegToMinBytes(new Uint8Array(await paddable.blob.arrayBuffer()), minBytes);
  return { blob: new Blob([bytes], { type: "image/jpeg" }), hitTarget: true, padded: true };
}

