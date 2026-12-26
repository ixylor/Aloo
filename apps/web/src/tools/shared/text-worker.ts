/// <reference lib="webworker" />

import { serveTasks, type TaskContext } from "../../../../../packages/worker-runtime/src/index";

type Handler = (payload: never, context: TaskContext) => unknown;

/** Serves a text tool's work in its worker: "run" takes { texts, settings }, as on the page. */
export function serveText<S, R>(compute: (texts: string[], settings: S) => R, more: Record<string, Handler> = {}) {
  serveTasks<Record<string, unknown>>(self as unknown as DedicatedWorkerGlobalScope, {
    run: ({ texts, settings }: { texts: string[]; settings: S }) => compute(texts, settings),
    ...more,
  } as Record<string, (payload: unknown, context: TaskContext) => unknown>);
}
