import { createEngineLoader } from "../../../../packages/engine-loader/src/index";
import manifest from "../generated/wasm-manifest.json";
import type { ZipEntry } from "../tools/compress-image/types";

const engines = createEngineLoader();

/** Loads the archive engine once per worker, on first use. */
export function loadArchive(signal: AbortSignal) {
  return engines.load("archive", async ({ signal }) => {
    const { createArchiveEngine } = await import("../../../../engines/archive/js/archive");
    const response = await fetch(manifest.archive, { signal });
    if (!response.ok) throw new Error("The ZIP tool could not be loaded. Check your connection and try again.");
    return createArchiveEngine(await response.arrayBuffer());
  }, { signal });
}

export async function zipImages(entries: ZipEntry[], signal: AbortSignal) {
  // Pictures are already compressed, so they are stored as they are. Names stay flat.
  const engine = await loadArchive(signal);
  const inputs = entries.map(({ name, blob }) => ({ path: name.replace(/[/\\]/g, "_"), file: blob }));
  return (await engine.zip(inputs, "store", { signal })).blob;
}
