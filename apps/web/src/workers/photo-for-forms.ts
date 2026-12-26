import type { TaskContext } from "../../../../packages/worker-runtime/src/index";
import { padJpegToMinBytes, setJpegDpi } from "../lib/jpeg-pad";
import { compressToTarget, fitDimensions } from "../lib/target-size";
import { cropRect, photoLimits, type PhotoPreview, type PhotoRequest, type PhotoResult } from "../tools/photo-for-forms/settings";
import { encodeCanvas, openImage, resizeCanvas } from "./image";
import { whitenBackground } from "./photo-background";

let photo: ImageBitmap | undefined;
let opening = 0;

function canvasContext(width: number, height: number) {
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) throw new Error("This browser cannot prepare the image. Try another browser.");
  context.imageSmoothingQuality = "high";
  context.fillStyle = "#fff";
  context.fillRect(0, 0, width, height);
  return context;
}

export async function openPhoto(file: File, { signal }: TaskContext): Promise<PhotoPreview> {
  const request = ++opening;
  photo?.close();
  photo = undefined;
  const bitmap = await openImage(file, signal);
  try {
    const { width, height } = bitmap;
    const preview = fitDimensions(width, height, { maxWidth: 480, maxHeight: 360 });
    const context = canvasContext(preview.width, preview.height);
    context.drawImage(bitmap, 0, 0, preview.width, preview.height);
    const blob = await encodeCanvas(context.canvas as OffscreenCanvas, "image/jpeg", 0.86);
    signal.throwIfAborted();
    if (request !== opening) throw new Error("Choose the photo again.");
    photo = bitmap;
    return { blob, width, height };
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

