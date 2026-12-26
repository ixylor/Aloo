/// <reference lib="webworker" />

import { serveTasks } from "../../../../packages/worker-runtime/src/index";
import { decryptFile, encryptFile, unlockedName } from "../lib/crypto-stream";

export interface LockRequest { file: File; password: string }
export interface LockReply { blob: Blob; name: string; milliseconds: number }

const worker = self as unknown as DedicatedWorkerGlobalScope;

// The password only lives in this message and the key made from it; neither is kept or logged.
serveTasks<{ lock: LockRequest; unlock: LockRequest }>(worker, {
  async lock({ file, password }, { signal, progress }): Promise<LockReply> {
    const started = performance.now();
    const blob = await encryptFile(file, file.name, password, { signal, onProgress: progress });
    return { blob, name: file.name + ".alloo", milliseconds: performance.now() - started };
  },
  async unlock({ file, password }, { signal, progress }): Promise<LockReply> {
    const started = performance.now();
    const unlocked = await decryptFile(file, password, { signal, onProgress: progress });
    return { blob: unlocked.blob, name: unlocked.name ?? unlockedName(file.name), milliseconds: performance.now() - started };
  },
});
