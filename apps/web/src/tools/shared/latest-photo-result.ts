import { hasAction, setAction } from "./file-steps";

/** Makes the newest picture asked for: when the action button is pressed, or straight away on a page without one. */
export function latestPhotoResult() {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let current: AbortController | undefined;

  function cancel() {
    clearTimeout(timer);
    current?.abort();
    setAction();
  }

  return {
    cancel,
    schedule(render: (signal: AbortSignal) => Promise<void>) {
      cancel();
      if (hasAction) {
        setAction(render);
        return;
      }
      const controller = new AbortController();
      current = controller;
      timer = setTimeout(() => void render(controller.signal), 160);
    },
  };
}
