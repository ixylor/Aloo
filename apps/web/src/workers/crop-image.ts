import type { TaskContext } from "../../../../packages/worker-runtime/src/index";
import type { CropRect } from "../tools/shared/crop-frame";
import { imagePreview, openEditableImage, saveEditedImage } from "./image";

let source: Awaited<ReturnType<typeof openEditableImage>> | undefined;

export async function openCrop(file: File, { signal }: TaskContext) {
  source?.bitmap.close();
  source = undefined;
  const image = await openEditableImage(file, signal);
  try {
    const preview = await imagePreview(image.bitmap, image.type === "jpeg" ? "image/jpeg" : "image/png");
    signal.throwIfAborted();
    source = image;
    return { ...preview, extension: image.type === "jpeg" ? "jpg" : image.type };
  } finally {
    if (source !== image) image.bitmap.close();
  }
}

export function saveCrop(box: CropRect) {
  if (!source) throw new Error("Choose the image again.");
  const { bitmap, type } = source;
  const { x, y, width, height } = box;
  if (![x, y, width, height].every(Number.isInteger) || x < 0 || y < 0 || width < 1 || height < 1 ||
      x + width > bitmap.width || y + height > bitmap.height) {
    throw new Error("Enter a crop area inside the image.");
  }
  return saveEditedImage(bitmap, type, width, height, box);
}
