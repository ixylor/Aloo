/// <reference lib="webworker" />

import { serveTasks } from "../../../../packages/worker-runtime/src/index";
import { detectBytes } from "../../../../engines/binary/js/binary";
import type { DetectedType } from "../lib/file-type";
import { loadBinary } from "./binary";

export interface DetectRequest { file: Blob }
export interface DetectReply { type: DetectedType | null; first: Uint8Array }

const worker = self as unknown as DedicatedWorkerGlobalScope;

serveTasks<{ detect: DetectRequest }>(worker, {
  /** Reads only the start of the file, so any size takes the same short time. */
  async detect({ file }, { signal }): Promise<DetectReply> {
    const [engine, buffer] = await Promise.all([loadBinary(signal), file.slice(0, detectBytes).arrayBuffer()]);
    signal.throwIfAborted();
    const head = new Uint8Array(buffer);
    return { type: engine.detect(head), first: head.slice(0, 16) };
  },
});
