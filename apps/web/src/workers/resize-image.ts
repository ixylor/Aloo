import type { TaskContext } from "../../../../packages/worker-runtime/src/index";
import { sizeMessage, validPixels, type ResizeRequest, type ResizeSource } from "../tools/resize-image/settings";
import { compressToTarget } from "../lib/target-size";
import { encodeCanvas, openEditableImage, resizeCanvas, saveEditedImage } from "./image";

export async function inspectResize(file: File, { signal }: TaskContext): Promise<ResizeSource> {
  const { bitmap, type, full: { width, height } } = await openEditableImage(file, signal);
  bitmap.close();
  return { width, height, extension: type === "jpeg" ? "jpg" : type };
}

export async function resize({ file, width, height, targetBytes }: ResizeRequest, { signal }: TaskContext) {
  if (!validPixels({ width, height })) throw new Error(sizeMessage);
  const { bitmap, type } = await openEditableImage(file, signal);
  try {
    if (targetBytes) {
      // PNG has no quality setting, so a PNG becomes a JPG here.
      const output = type === "webp" ? "image/webp" : "image/jpeg";
      const canvas = resizeCanvas(bitmap, width, height, output === "image/webp").canvas as OffscreenCanvas;
      try {
        const { blob } = await compressToTarget((quality) => {
          signal.throwIfAborted();
          // Never above the quality of resizing alone, so asking for a smaller file cannot give a bigger one.
          return encodeCanvas(canvas, output, quality * .9);
        }, { targetBytes, allowDownscale: false });
        return blob;
      } finally {
        canvas.width = canvas.height = 1;
      }
    }
    return await saveEditedImage(bitmap, type, width, height);
  } finally {
    bitmap.close();
  }
}
