import { serveTasks, type TaskContext } from "../../../../packages/worker-runtime/src/index";
import { coverPixels, maxBoxes, pixelBox, type CoverStyle } from "../lib/hide-details";
import type { CropRect } from "../tools/shared/crop-frame";
import { editedImageFormat, imagePreview, openEditableImage, saveEditedCanvas } from "./image";

type CoverRequest = { boxes: CropRect[]; style: CoverStyle };
export type HiddenImage = { blob: Blob; preview?: Blob };

let source: Awaited<ReturnType<typeof openEditableImage>> | undefined;

async function openPicture(file: File, { signal }: TaskContext) {
  source?.bitmap.close();
  source = undefined;
  const image = await openEditableImage(file, signal);
  try {
    const preview = await imagePreview(image.bitmap, "image/png");
    signal.throwIfAborted();
    source = image;
    return { ...preview, extension: editedImageFormat(image.type).extension };
  } finally {
    if (source !== image) image.bitmap.close();
  }
}

async function savePicture({ boxes, style }: CoverRequest): Promise<HiddenImage> {
  if (!source) throw new Error("Choose the picture again.");
  if (!boxes.length || boxes.length > maxBoxes) throw new Error("Use between 1 and 50 boxes.");
  const { bitmap, type } = source;
  const { width, height } = bitmap;
  const canvas = new OffscreenCanvas(width, height);
  try {
    const context = canvas.getContext("2d");
    if (!context) throw new Error("This browser cannot prepare the picture.");
    context.drawImage(bitmap, 0, 0);
    for (const box of boxes) {
      const area = pixelBox(box, width, height);
      if (style === "squares") {
        const pixels = context.getImageData(area.x, area.y, area.width, area.height);
        coverPixels(pixels.data, area.width, area.height, { ...area, x: 0, y: 0 }, style);
        context.putImageData(pixels, area.x, area.y);
      } else {
        context.fillStyle = style;
        context.fillRect(area.x, area.y, area.width, area.height);
      }
    }
    const preview = style === "squares" ? (await imagePreview(canvas, "image/png")).blob : undefined;
    const blob = await saveEditedCanvas(canvas, editedImageFormat(type).output);
    return { blob, preview };
  } finally {
    if (canvas.width !== 1 || canvas.height !== 1) canvas.width = canvas.height = 1;
  }
}

serveTasks<{ openPicture: File; savePicture: CoverRequest }>(self as unknown as DedicatedWorkerGlobalScope, {
  openPicture, savePicture,
});
