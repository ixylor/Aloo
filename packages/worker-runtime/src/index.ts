interface TaskPort {
  postMessage(message: unknown, transfer: Transferable[]): void;
  addEventListener(type: "message", listener: (event: MessageEvent) => void): void;
  addEventListener(type: "error" | "messageerror", listener: () => void): void;
  removeEventListener(type: "message", listener: (event: MessageEvent) => void): void;
  removeEventListener(type: "error" | "messageerror", listener: () => void): void;
  start?(): void;
}

interface TaskOptions {
  signal?: AbortSignal;
  transfer?: Transferable[];
  onProgress?: (value: number) => void;
  /** Receives each value the task sends with `emit`; the task waits until this returns (or its
   * promise settles). If it throws, the task's `emit` rejects with the same message. */
  onEvent?: (value: unknown) => unknown;
}

export interface TaskContext {
  signal: AbortSignal;
  progress(value: number): void;
  transfer(...items: Transferable[]): void;
  /** Sends a value to the main side and resolves once it has been handled there, so a task can
   * hand over results one at a time. Rejects if the task is cancelled meanwhile. */
  emit(value: unknown, transfer?: Transferable[]): Promise<void>;
}

type Request =
  | { kind: "run"; id: string; type: string; payload: unknown }
  | { kind: "cancel"; id: string }
  | { kind: "ack"; id: string; seq: number; error?: string };

type Reply =
  | { kind: "progress"; id: string; value: number }
  | { kind: "event"; id: string; seq: number; value: unknown }
  | { kind: "result"; id: string; value: unknown }
  | { kind: "error"; id: string; name: string; message: string };

export function runTask<T = unknown>(port: TaskPort, type: string, payload: unknown, opts: TaskOptions = {}): Promise<T> {
  if (opts.signal?.aborted) return Promise.reject(opts.signal.reason);
  const id = crypto.randomUUID();

  return new Promise<T>((resolve, reject) => {
    function cleanup() {
      finished = true;
      port.removeEventListener("message", onMessage);
      port.removeEventListener("error", onFailure);
      port.removeEventListener("messageerror", onFailure);
      opts.signal?.removeEventListener("abort", onAbort);
    }

    function onFailure() {
      cleanup();
      reject(new Error("The tool stopped unexpectedly. Please try again."));
    }

    function onAbort() {
      cleanup();
      reject(opts.signal?.reason);
      try {
        port.postMessage({ kind: "cancel", id } satisfies Request, []);
      } catch {
        // The port may have closed before cancellation.
      }
    }

    let finished = false;
    async function handleEvent(seq: number, value: unknown) {
      let error: string | undefined;
      try {
        await opts.onEvent?.(value);
      } catch (reason) {
        error = reason instanceof Error ? reason.message : String(reason);
      }
      if (finished) return;
      try {
        port.postMessage({ kind: "ack", id, seq, error } satisfies Request, []);
      } catch {
        // The port may have closed meanwhile.
      }
    }

    function onMessage(event: MessageEvent<Reply>) {
      const reply = event.data;
      if (reply?.id !== id) return;
      switch (reply.kind) {
        case "progress":
          opts.onProgress?.(reply.value);
          break;
        case "event":
          void handleEvent(reply.seq, reply.value);
          break;
        case "result":
          cleanup();
          resolve(reply.value as T);
          break;
        case "error": {
          cleanup();
          const error = new Error(reply.message);
          error.name = reply.name;
          reject(error);
          break;
        }
      }
    }

    port.addEventListener("message", onMessage);
    port.addEventListener("error", onFailure);
    port.addEventListener("messageerror", onFailure);
    opts.signal?.addEventListener("abort", onAbort, { once: true });
    try {
      port.start?.();
      port.postMessage({ kind: "run", id, type, payload } satisfies Request, opts.transfer ?? []);
    } catch (error) {
      cleanup();
      reject(error);
    }
  });
}

export function serveTasks<Payloads extends Record<string, unknown>>(
  port: TaskPort,
  handlers: { [K in keyof Payloads]: (payload: Payloads[K], context: TaskContext) => unknown },
) {
  const running = new Map<string, AbortController>();
  /** Events waiting for the main side, by task id and sequence number. */
  const waiting = new Map<string, { resolve(): void; reject(error: Error): void }>();

  async function onMessage(event: MessageEvent<Request>) {
    const request = event.data;
    if (request?.kind === "cancel") {
      running.get(request.id)?.abort();
      return;
    }
    if (request?.kind === "ack") {
      const key = `${request.id}:${request.seq}`;
      const pending = waiting.get(key);
      waiting.delete(key);
      if (request.error === undefined) pending?.resolve();
      else pending?.reject(new Error(request.error));
      return;
    }
    if (request?.kind !== "run" || running.has(request.id)) return;

    const { id, type, payload } = request;
    const controller = new AbortController();
    const transfers: Transferable[] = [];
    let seq = 0;
    running.set(id, controller);
    try {
      const handler = Object.hasOwn(handlers, type) ? handlers[type as keyof Payloads] : undefined;
      if (!handler) throw new Error(`Unknown task: ${type}`);
      const value = await handler(payload as Payloads[keyof Payloads], {
        signal: controller.signal,
        progress(value) {
          if (!controller.signal.aborted) port.postMessage({ kind: "progress", id, value } satisfies Reply, []);
        },
        transfer(...items) {
          transfers.push(...items);
        },
        emit(value, transfer = []) {
          const { signal } = controller;
          if (signal.aborted) return Promise.reject(signal.reason);
          const key = `${id}:${seq}`;
          const message = { kind: "event", id, seq: seq++, value } satisfies Reply;
          return new Promise<void>((resolve, reject) => {
            const onAbort = () => {
              waiting.delete(key);
              reject(signal.reason);
            };
            signal.addEventListener("abort", onAbort, { once: true });
            waiting.set(key, {
              resolve() { signal.removeEventListener("abort", onAbort); resolve(); },
              reject(error) { signal.removeEventListener("abort", onAbort); reject(error); },
            });
            try {
              port.postMessage(message, transfer);
            } catch (error) {
              waiting.delete(key);
              signal.removeEventListener("abort", onAbort);
              reject(error);
            }
          });
        },
      });
      if (!controller.signal.aborted) port.postMessage({ kind: "result", id, value } satisfies Reply, transfers);
    } catch (error) {
      if (!controller.signal.aborted) {
        const { name, message } = error instanceof Error ? error : new Error(String(error));
        port.postMessage({ kind: "error", id, name, message } satisfies Reply, []);
      }
    } finally {
      running.delete(id);
    }
  }

  port.addEventListener("message", onMessage);
  port.start?.();
  return () => {
    port.removeEventListener("message", onMessage);
    for (const controller of running.values()) controller.abort();
    running.clear();
  };
}
