import type { TaskContext } from "../../../../packages/worker-runtime/src/index";
import { imagePreview, openImage } from "./image";

export async function previewPhoto(file: File, { signal }: TaskContext) {
  const bitmap = await openImage(file, signal);
  try {
    return await imagePreview(bitmap, "image/png");
  } finally {
    bitmap.close();
  }
}

export function drawTurned(context: OffscreenCanvasRenderingContext2D, bitmap: ImageBitmap, turns: number,
  x: number, y: number, scale: number) {
  context.save();
  context.translate(x, y);
  context.rotate(turns * Math.PI / 2);
  context.drawImage(bitmap, -bitmap.width * scale / 2, -bitmap.height * scale / 2,
    bitmap.width * scale, bitmap.height * scale);
  context.restore();
}

// A cancelled decode or encode may still be finishing when the next request arrives.
let previous: Promise<unknown> = Promise.resolve();
export function serial<P, R>(task: (payload: P, context: TaskContext) => Promise<R>) {
  return (payload: P, context: TaskContext) => {
    const next = previous.then(() => {
      context.signal.throwIfAborted();
      return task(payload, context);
    });
    previous = next.catch(() => {});
    return next;
  };
}

