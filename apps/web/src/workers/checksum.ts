/// <reference lib="webworker" />

import { serveTasks } from "../../../../packages/worker-runtime/src/index";
import { sha1Limit, type HashName } from "../lib/checksum";
import type { StreamHash } from "../../../../engines/binary/js/binary";
import { loadBinary } from "./binary";

/** Each piece of the file read at a time. Only this piece and the next are held in memory. */
const sliceSize = 8 * 1024 * 1024;

export interface HashRequest { file: File; algorithms: HashName[] }
export interface HashReply { results: Partial<Record<HashName, string>>; milliseconds: number }

const worker = self as unknown as DedicatedWorkerGlobalScope;

function hex(buffer: ArrayBuffer) {
  return Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

serveTasks<{ hash: HashRequest }>(worker, {
  async hash({ file, algorithms }, { signal, progress }): Promise<HashReply> {
    const started = performance.now();
    const streamed = algorithms.filter((name): name is StreamHash => name !== "sha1");
    const results: HashReply["results"] = {};

    if (streamed.length) {
      const engine = await loadBinary(signal);
      const hasher = engine.createHasher(streamed);
      try {
        // Start reading the next piece while the current one is being hashed.
        let next = file.slice(0, sliceSize).arrayBuffer();
        for (let offset = 0; offset < file.size; offset += sliceSize) {
          const piece = new Uint8Array(await next);
          signal.throwIfAborted();
          const following = offset + sliceSize;
          if (following < file.size) next = file.slice(following, following + sliceSize).arrayBuffer();
          hasher.update(piece);
          progress(Math.min(following, file.size) / file.size);
        }
        Object.assign(results, hasher.digest());
      } finally {
        hasher.dispose();
      }
    }

    if (algorithms.includes("sha1")) {
      if (file.size > sha1Limit) throw new Error("SHA-1 can only be made for files up to 256 MB.");
      results.sha1 = hex(await crypto.subtle.digest("SHA-1", await file.arrayBuffer()));
    }
    return { results, milliseconds: performance.now() - started };
  },
});
