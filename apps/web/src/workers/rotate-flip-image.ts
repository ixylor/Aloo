import type { TaskContext } from "../../../../packages/worker-runtime/src/index";
import { turnedSize, turnMatrix, type Turn } from "../lib/turn";
import { decodeImage, editedImageFormat, imagePreview, saveEditedCanvas } from "./image";

export type TurnRequest = { file: File; turn: Turn };
export type TurnPreview = Awaited<ReturnType<typeof openTurnPreview>>;

export async function openTurnPreview(file: File, { signal }: TaskContext) {
  const { bitmap, type } = await decodeImage(file, signal);
  try {
    const { extension } = editedImageFormat(type);
    const preview = await imagePreview(bitmap, type === "jpeg" ? "image/jpeg" : "image/png",
      { maxWidth: 144, maxHeight: 144 });
    return { ...preview, extension };
  } finally {
    bitmap.close();
  }
}

export async function saveTurn({ file, turn }: TurnRequest, { signal }: TaskContext) {
  const { bitmap, type } = await decodeImage(file, signal);
  const { width, height } = turnedSize(turn, bitmap.width, bitmap.height);
  const { output } = editedImageFormat(type);
  let canvas: OffscreenCanvas;
  try {
    canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext("2d", { alpha: output !== "image/jpeg" });
    if (!context) throw new Error("This browser cannot prepare an image of this size.");
    context.imageSmoothingEnabled = false;
    context.setTransform(...turnMatrix(turn, bitmap.width, bitmap.height));
    context.drawImage(bitmap, 0, 0);
  } finally {
    bitmap.close();
  }
  return saveEditedCanvas(canvas, output);
}
