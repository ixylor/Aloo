/// <reference lib="webworker" />

import { serveTasks } from "../../../../packages/worker-runtime/src/index";
import { defaultBudget, type ArchiveEngine, type ZipEntry, type ZipMode } from "../../../../engines/archive/js/archive";
import { loadArchive } from "./archive-engine";

export type EntrySummary = Omit<ZipEntry, "record">;
export interface ListRequest { file: File }
export interface ListReply { entries: EntrySummary[]; zip64: boolean }
export interface ExtractRequest { file: File; indexes: number[] }
/** Sent (with `emit`) for each file as soon as it is taken out; the next waits until the page has it. */
export type ExtractedFile = { index: number; name: string; blob: Blob } | { index: number; name: string; error: string };
/** Bytes made in total. */
export interface ExtractReply { bytes: number }
export interface ZipRequest { inputs: { path: string; file: File }[]; mode: ZipMode }
export interface ZipReply { blob: Blob; before: number; after: number; files: number; stored: number; milliseconds: number }

const worker = self as unknown as DedicatedWorkerGlobalScope;
/** The archive listed last; extraction uses its entry records. */
let listed: { key: string; entries: ZipEntry[] } | undefined;
const keyOf = (file: File) => `${file.name}\n${file.size}\n${file.lastModified}`;

async function entriesOf(engine: ArchiveEngine, file: File) {
  if (listed?.key !== keyOf(file)) listed = { key: keyOf(file), entries: (await engine.list(file)).entries };
  return listed.entries;
}

serveTasks<{ list: ListRequest; extract: ExtractRequest; zip: ZipRequest }>(worker, {
  async list({ file }, { signal }): Promise<ListReply> {
    const engine = await loadArchive(signal);
    listed = undefined;
    const { entries, zip64 } = await engine.list(file);
    listed = { key: keyOf(file), entries };
    return { entries: entries.map(({ record: _record, ...entry }) => entry), zip64 };
  },

  async extract({ file, indexes }, { signal, progress, emit }): Promise<ExtractReply> {
    const engine = await loadArchive(signal);
    const entries = await entriesOf(engine, file);
    const chosen = indexes.map((index) => entries[index]).filter(Boolean);
    const total = chosen.reduce((sum, entry) => sum + entry.compressed, 0) || 1;
    // One file at a time: each is handed to the page, which starts its download, before the
    // next is taken out. The zip bomb check and the 2 GB limit cover the whole task.
    const { output } = await engine.extractEach(file, chosen, {
      signal, budget: defaultBudget,
      onProgress: (read) => progress(Math.min(1, read / total)),
      onFile: (item) => emit("blob" in item
        ? { index: item.entry.index, name: item.entry.name, blob: item.blob }
        : { index: item.entry.index, name: item.entry.name, error: item.error } satisfies ExtractedFile),
    });
    return { bytes: output };
  },

  async zip({ inputs, mode }, { signal, progress }): Promise<ZipReply> {
    const started = performance.now();
    const engine = await loadArchive(signal);
    const total = inputs.reduce((sum, input) => sum + input.file.size, 0) || 1;
    const result = await engine.zip(inputs, mode, { signal, onProgress: (done) => progress(done / total) });
    return {
      blob: result.blob, before: result.before, after: result.blob.size, files: result.entries.length,
      stored: result.entries.filter((entry) => entry.stored && entry.size > 0).length,
      milliseconds: performance.now() - started,
    };
  },
});
