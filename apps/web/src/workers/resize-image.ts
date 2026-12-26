import type { TaskContext } from "../../../../packages/worker-runtime/src/index";
import { sizeMessage, validPixels, type ResizeRequest, type ResizeSource } from "../tools/resize-image/settings";
import { decodeImage, encodeCanvas, resizeCanvas } from "./image";

async function open(file: File, signal: AbortSignal) {
  const { bitmap, type } = await decodeImage(file, signal);
  if (type === "bmp" || type === "gif") {
    bitmap.close();
    throw new Error("Choose a JPG, PNG, or WebP image.");
  }
  return { bitmap, type };
}

export async function inspectResize(file: File, { signal }: TaskContext): Promise<ResizeSource> {
  const { bitmap, type } = await open(file, signal);
  const { width, height } = bitmap;
  bitmap.close();
  return { width, height, extension: type === "jpeg" ? "jpg" : type };
}

export async function resize({ file, width, height }: ResizeRequest, { signal }: TaskContext) {
  if (!validPixels({ width, height })) throw new Error(sizeMessage);
  const { bitmap, type } = await open(file, signal);
  let canvas: OffscreenCanvas;
  try {
    canvas = resizeCanvas(bitmap, width, height, type !== "jpeg").canvas as OffscreenCanvas;
  } finally {
    bitmap.close();
  }
  try {
    return await encodeCanvas(canvas, `image/${type}`, 0.92,
      "This browser cannot save the original file type. Try another browser.");
  } finally {
    canvas.width = canvas.height = 1;
  }
}
