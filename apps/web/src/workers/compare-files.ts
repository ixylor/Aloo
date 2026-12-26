/// <reference lib="webworker" />

import { serveTasks } from "../../../../packages/worker-runtime/src/index";
import { excerptLength, excerptStart, type Comparison, type Excerpt } from "../lib/compare-files";
import { loadBinary } from "./binary";

/** Each piece of each file read at a time. Only this pair of pieces and the next are held in
 * memory, never a whole file. */
const sliceSize = 8 * 1024 * 1024;

export interface CompareRequest { first: Blob; second: Blob; stopAtFirst: boolean; checksums: boolean }
export interface CompareReply extends Comparison {
  excerpt?: Excerpt;
  sha256?: [string, string];
  milliseconds: number;
}

const worker = self as unknown as DedicatedWorkerGlobalScope;

serveTasks<{ compare: CompareRequest }>(worker, {
  async compare({ first, second, stopAtFirst, checksums }, { signal, progress }): Promise<CompareReply> {
    const started = performance.now();
    const engine = await loadBinary(signal);
    const shared = Math.min(first.size, second.size);
    // Checksums need every byte of both files; comparing needs only the bytes both have.
    const limit = checksums ? Math.max(first.size, second.size) : shared;
    const hashers = checksums ? [engine.createHasher(["sha256"]), engine.createHasher(["sha256"])] : [];
    const read = (offset: number) => Promise.all([
      first.slice(offset, offset + sliceSize).arrayBuffer(),
      second.slice(offset, offset + sliceSize).arrayBuffer(),
    ]);

    let firstDiff = -1;
    let counted = 0;
    let compared = 0;
    try {
      let next = limit > 0 ? read(0) : undefined;
      for (let offset = 0; next; offset += sliceSize) {
        const [a, b] = (await next).map((buffer) => new Uint8Array(buffer));
        signal.throwIfAborted();
        const following = offset + sliceSize;
        // Start reading the next pair while this one is compared.
        next = following < limit ? read(following) : undefined;

        const comparing = compared < shared && !(stopAtFirst && firstDiff >= 0);
        if (comparing) {
          const length = Math.min(a.length, b.length, shared - offset);
          const found = engine.compare(a.subarray(0, length), b.subarray(0, length));
          if (firstDiff < 0 && found.firstDiff >= 0) firstDiff = offset + found.firstDiff;
          counted += found.diffCount;
          compared = offset + length;
        }
        for (const [index, hasher] of hashers.entries()) hasher.update(index ? b : a);
        progress(Math.min(following, limit) / limit);

        if (!checksums && stopAtFirst && firstDiff >= 0) {
          next?.catch(() => {});
          break;
        }
      }

      const extra = Math.abs(first.size - second.size);
      if (firstDiff < 0 && extra) firstDiff = shared;
      const reply: CompareReply = {
        firstSize: first.size,
        secondSize: second.size,
        firstDiff,
        diffCount: compared >= shared ? counted + extra : null,
        milliseconds: 0,
      };
      if (firstDiff >= 0) {
        const start = excerptStart(firstDiff);
        const [a, b] = await Promise.all([first, second].map((file) => file.slice(start, start + excerptLength).arrayBuffer()));
        reply.excerpt = { start, first: new Uint8Array(a), second: new Uint8Array(b) };
      }
      if (checksums) {
        const [a, b] = hashers.map((hasher) => hasher.digest().sha256!);
        reply.sha256 = [a, b];
      }
      reply.milliseconds = performance.now() - started;
      return reply;
    } finally {
      for (const hasher of hashers) hasher.dispose();
    }
  },
});
