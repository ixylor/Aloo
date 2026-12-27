export function photoWorker(create: () => Worker) {
  let worker: Worker | undefined;
  function stop() {
    worker?.terminate();
    worker = undefined;
  }
  return {
    stop,
    start() {
      if (!worker) {
        worker = create();
        worker.addEventListener("error", stop, { once: true });
        worker.addEventListener("messageerror", stop, { once: true });
      }
      return worker;
    },
  };
}
