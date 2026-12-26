/// <reference lib="webworker" />
// Makes the SHA-256 of each file being sent or received, piece by piece as it moves, so a file
// is checked without reading it twice or holding it in memory.

import { serveTasks } from "../../../../packages/worker-runtime/src/index";
import { loadBinary } from "./binary";

export interface HashUpdate { id: string; parts: ArrayBuffer[] }
export interface HashFinish { id: string }

type Hasher = ReturnType<Awaited<ReturnType<typeof loadBinary>>["createHasher"]>;

const worker = self as unknown as DedicatedWorkerGlobalScope;
const hashers = new Map<string, Hasher>();

async function hasher(id: string, signal: AbortSignal) {
  let current = hashers.get(id);
  if (!current) {
    const engine = await loadBinary(signal);
    current = hashers.get(id) ?? engine.createHasher(["sha256"]);
    hashers.set(id, current);
  }
  return current;
}

serveTasks<{ update: HashUpdate; finish: HashFinish; drop: HashFinish }>(worker, {
  async update({ id, parts }, { signal }) {
    const current = await hasher(id, signal);
    for (const part of parts) current.update(new Uint8Array(part));
  },
  async finish({ id }, { signal }) {
    const current = await hasher(id, signal);
    hashers.delete(id);
    try {
      return current.digest().sha256!;
    } finally {
      current.dispose();
    }
  },
  drop({ id }) {
    hashers.get(id)?.dispose();
    hashers.delete(id);
  },
});
