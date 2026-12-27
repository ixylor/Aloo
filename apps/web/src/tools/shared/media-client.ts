/** The worker for the video and sound tools. The engine inside it loads on the first file. */
let worker: Worker | undefined;

export function mediaWorker() {
  if (!worker) {
    worker = new Worker(new URL("../../workers/media.ts", import.meta.url), { type: "module" });
    worker.addEventListener("error", mediaWorker.stop, { once: true });
    worker.addEventListener("messageerror", mediaWorker.stop, { once: true });
  }
  return worker;
}

/** Ends the worker at once (the engine cannot be interrupted while it works). */
mediaWorker.stop = () => {
  worker?.terminate();
  worker = undefined;
};
