import type { TaskContext } from "../../../../packages/worker-runtime/src/index";
import { sizeMessage, validPixels, type ResizeRequest, type ResizeSource } from "../tools/resize-image/settings";
import { openEditableImage, saveEditedImage } from "./image";

export async function inspectResize(file: File, { signal }: TaskContext): Promise<ResizeSource> {
  const { bitmap, type } = await openEditableImage(file, signal);
  const { width, height } = bitmap;
  bitmap.close();
  return { width, height, extension: type === "jpeg" ? "jpg" : type };
}

export async function resize({ file, width, height }: ResizeRequest, { signal }: TaskContext) {
  if (!validPixels({ width, height })) throw new Error(sizeMessage);
  const { bitmap, type } = await openEditableImage(file, signal);
  try {
    return saveEditedImage(bitmap, type, width, height);
  } finally {
    bitmap.close();
  }
}
