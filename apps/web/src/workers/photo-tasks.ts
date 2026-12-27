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

