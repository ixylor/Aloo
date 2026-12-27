export function latestPhotoResult() {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let current: AbortController | undefined;

  function cancel() {
    clearTimeout(timer);
    current?.abort();
  }

  return {
    cancel,
    schedule(render: (signal: AbortSignal) => Promise<void>) {
      cancel();
      const controller = new AbortController();
      current = controller;
      timer = setTimeout(() => void render(controller.signal), 160);
    },
  };
}
