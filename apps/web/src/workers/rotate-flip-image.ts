import type { TaskContext } from "../../../../packages/worker-runtime/src/index";
import { turnedSize, turnMatrix, type Turn } from "../lib/turn";
import { decodeImage, imagePreview, saveImageCanvas } from "./image";

export type TurnRequest = { file: File; turn: Turn };
export type TurnPreview = Awaited<ReturnType<typeof openTurnPreview>>;

export async function openTurnPreview(file: File, { signal }: TaskContext) {
  const { bitmap, type } = await decodeImage(file, signal);
  try {
    const extension = type === "jpeg" ? "jpg" : type === "webp" ? "webp" : "png";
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
  const output = type === "jpeg" ? "image/jpeg" : type === "webp" ? "image/webp" : "image/png";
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
  return saveImageCanvas(canvas, output, "This browser cannot save the original file type. Try another browser.");
}
