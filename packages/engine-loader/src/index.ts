interface LoadOptions {
  signal?: AbortSignal;
  onProgress?: (value: number) => void;
}

interface LoadContext {
  signal: AbortSignal;
  progress(value: number): void;
}

interface Entry {
  controller: AbortController;
  listeners: Set<LoadOptions>;
  promise: Promise<unknown>;
  loaded: boolean;
  value?: unknown;
}

function dispose(value: unknown) {
  (value as { dispose?: () => void } | null)?.dispose?.();
}

export function createEngineLoader() {
  const entries = new Map<string, Entry>();

  function release(id: string) {
    const entry = entries.get(id);
    if (!entry) return;
    entries.delete(id);
    if (entry.loaded) dispose(entry.value);
    else entry.controller.abort();
  }

  function load<T>(id: string, factory: (context: LoadContext) => T | PromiseLike<T>, opts: LoadOptions = {}): Promise<T> {
    if (opts.signal?.aborted) return Promise.reject(opts.signal.reason);

    let entry = entries.get(id);
    if (!entry) {
      const controller = new AbortController();
      const listeners = new Set<LoadOptions>();
      const promise = Promise.resolve().then(() => {
        controller.signal.throwIfAborted();
        return factory({
          signal: controller.signal,
          progress(value) {
            for (const listener of listeners) listener.onProgress?.(value);
          },
        });
      }).then((value) => {
        if (controller.signal.aborted) {
          dispose(value);
          throw controller.signal.reason;
        }
        current.value = value;
        current.loaded = true;
        return value;
      }).catch((error: unknown) => {
        if (entries.get(id) === current) entries.delete(id);
        throw error;
      });

      const current: Entry = { controller, listeners, promise, loaded: false };
      entries.set(id, current);
      entry = current;
    }

    const current = entry;
    const listener = { ...opts };
    current.listeners.add(listener);
    return new Promise<T>((resolve, reject) => {
      function cleanup() {
        current.listeners.delete(listener);
        opts.signal?.removeEventListener("abort", onAbort);
        current.controller.signal.removeEventListener("abort", onRelease);
      }

      function onAbort() {
        cleanup();
        reject(opts.signal?.reason);
        if (!current.loaded && current.listeners.size === 0 && entries.get(id) === current) release(id);
      }

      function onRelease() {
        cleanup();
        reject(current.controller.signal.reason);
      }

      opts.signal?.addEventListener("abort", onAbort, { once: true });
      current.controller.signal.addEventListener("abort", onRelease, { once: true });
      current.promise.then((value) => {
        cleanup();
        resolve(value as T);
      }, (error: unknown) => {
        cleanup();
        reject(error);
      });
    });
  }

  return { load, release, isLoaded: (id: string) => entries.get(id)?.loaded === true };
}
