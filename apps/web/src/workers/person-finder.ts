/// <reference lib="webworker" />
// Finds people with MODNet (Apache-2.0) run by ONNX Runtime Web (MIT). Loaded only when the
// person presses "Find the person". The files are kept in the Cache API under a versioned
// name and checked with SHA-256 every time before use.
import type * as Ort from "onnxruntime-web";
import type { MaskSession } from "../../../../engines/mask/js/mask";
import manifest from "../generated/model-manifest.json";
import { inputTensor, isGzip, joinParts, matteSize, matteToMask, sha256Hex, type MatteSize } from "../lib/person-matte";
import { personCache } from "../lib/person-download";

export type Engine = "gpu" | "cpu";

interface Finder { ort: typeof Ort; session: Ort.InferenceSession; engine: Engine }
let finder: Promise<Finder> | undefined;
/** How the last run went: which chip ran it and how long the model took, in seconds. */
export let lastRun: { engine: Engine; seconds: number } | undefined;

export class FinderUnavailable extends Error {}

async function stored(cache: Cache | undefined, url: string) {
  const hit = await cache?.match(url);
  if (hit) return new Uint8Array(await hit.arrayBuffer());
  return undefined;
}

/** Fetches one file (from the cache when it is there), checks it, and keeps it for next time. */
async function getFile(
  cache: Cache | undefined, url: string, check: (bytes: Uint8Array) => Promise<Uint8Array | undefined>,
  signal: AbortSignal, onBytes: (count: number) => void,
) {
  const kept = await stored(cache, url);
  if (kept) {
    const ready = await check(kept);
    if (ready) {
      onBytes(kept.length);
      return ready;
    }
    await cache?.delete(url);
  }
  let response: Response;
  try {
    response = await fetch(url, { signal, cache: "no-cache" });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new FinderUnavailable("Alloo could not download the person finder. Check your connection and try again.");
  }
  if (!response.ok || !response.body) {
    throw new FinderUnavailable("Alloo could not download the person finder. Check your connection and try again.");
  }
  const chunks: Uint8Array[] = [];
  let length = 0;
  const reader = response.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    length += value.length;
    onBytes(value.length);
  }
  const bytes = joinParts(chunks, length);
  const ready = await check(bytes);
  if (!ready) throw new FinderUnavailable("The person finder did not download correctly. Try again.");
  await cache?.put(url, new Response(bytes)).catch(() => undefined);
  return ready;
}

const matches = (sha256: string) => async (bytes: Uint8Array) => (await sha256Hex(bytes)) === sha256 ? bytes : undefined;

/** The runtime's WebAssembly is stored gzipped; a server may already have unpacked it. */
const runtimeCheck = (sha256: string) => async (bytes: Uint8Array) => {
  let plain = bytes;
  if (isGzip(bytes)) {
    try {
      plain = new Uint8Array(await new Response(new Blob([bytes as BlobPart]).stream()
        .pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
    } catch {
      return undefined;
    }
  }
  return (await sha256Hex(plain)) === sha256 ? plain : undefined;
};

async function openCache() {
  try {
    const cache = await caches.open(personCache);
    // Older versions of the files are no longer needed.
    for (const name of await caches.keys()) {
      if (name.startsWith("alloo-model-") && name !== personCache) await caches.delete(name);
    }
    return cache;
  } catch {
    return undefined;
  }
}

async function graphicsChip() {
  try {
    type Adapter = { features: { has(name: string): boolean } };
    const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<Adapter | null> } }).gpu;
    // The graphics chip build of the runtime needs JavaScript promise integration.
    if (!gpu || typeof (WebAssembly as unknown as { Suspending?: unknown }).Suspending !== "function") return false;
    // The model works in half precision, which the chip must support.
    return Boolean((await gpu.requestAdapter())?.features.has("shader-f16"));
  } catch {
    return false;
  }
}

async function start(engine: Engine, model: Uint8Array, cache: Cache | undefined, signal: AbortSignal,
  onBytes: (count: number) => void): Promise<Finder> {
  const files = manifest[engine];
  const wasm = await getFile(cache, files.wasm.url, runtimeCheck(files.wasm.sha256), signal, onBytes);
  let ort: typeof Ort;
  try {
    ort = await import(/* @vite-ignore */ files.module);
  } catch {
    throw new FinderUnavailable("Alloo could not download the person finder. Check your connection and try again.");
  }
  ort.env.wasm.wasmBinary = wasm;
  ort.env.wasm.proxy = false;
  // Threads need a cross-origin isolated page; otherwise one thread.
  ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.max(1, Math.min(4, navigator.hardwareConcurrency || 1)) : 1;
  const session = await ort.InferenceSession.create(model, {
    executionProviders: [engine === "gpu" ? "webgpu" : "wasm"],
    graphOptimizationLevel: "all",
  });
  return { ort, session, engine };
}

function load(signal: AbortSignal, progress?: (value: number) => void): Promise<Finder> {
  finder ??= (async () => {
    const cache = await openCache();
    const useGpu = await graphicsChip();
    const total = manifest.model.bytes + manifest[useGpu ? "gpu" : "cpu"].wasm.bytes;
    let done = 0;
    const onBytes = (count: number) => {
      done += count;
      progress?.(Math.min(99, Math.round((done / total) * 100)));
    };
    const parts: Uint8Array[] = [];
    for (const part of manifest.model.parts) {
      parts.push(await getFile(cache, part.url, matches(part.sha256), signal, onBytes));
    }
    const model = joinParts(parts, manifest.model.bytes);
    if ((await sha256Hex(model)) !== manifest.model.sha256) {
      throw new FinderUnavailable("The person finder did not download correctly. Try again.");
    }
    if (useGpu) {
      try {
        return await start("gpu", model, cache, signal, onBytes);
      } catch (error) {
        if (signal.aborted) throw error;
        // Some graphics chips cannot run it; the processor can.
      }
    }
    return await start("cpu", model, cache, signal, onBytes);
  })();
  finder.catch(() => { finder = undefined; });
  return finder;
}

/** Returns one byte per pixel at the person finder's working size. */
export async function findPersonMask(pixels: Uint8ClampedArray, size: MatteSize, signal: AbortSignal,
  progress?: (value: number) => void) {
  let ready: Finder;
  try {
    ready = await load(signal, progress);
  } catch (error) {
    if (signal.aborted || error instanceof FinderUnavailable) throw error;
    throw new FinderUnavailable("This browser could not start the person finder.");
  }
  signal.throwIfAborted();
  progress?.(100);
  const { ort, session: model, engine } = ready;
  const input = new ort.Tensor("float32", inputTensor(pixels, size), [1, 3, size.paddedHeight, size.paddedWidth]);
  const started = performance.now();
  let output: Ort.Tensor;
  try {
    const result = await model.run({ [model.inputNames[0]]: input });
    output = result[model.outputNames[0]];
  } finally {
    input.dispose();
  }
  const matte = (await output.getData()) as Float32Array;
  output.dispose();
  lastRun = { engine, seconds: (performance.now() - started) / 1000 };
  signal.throwIfAborted();
  return matteToMask(matte, size);
}

/** Fills the session's first guess with the person matte. Returns 0 (no background colours). */
export async function findPerson(session: MaskSession, signal: AbortSignal, progress?: (value: number) => void) {
  const size = matteSize(session.width, session.height);
  const { pixels } = session.preview(size.width, size.height, undefined, true);
  const mask = await findPersonMask(pixels, size, signal, progress);
  session.setBase(mask, size.width, size.height);
  return 0;
}
