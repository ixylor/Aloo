import { createEngineLoader } from "../../../../packages/engine-loader/src/index";
import manifest from "../generated/wasm-manifest.json";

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
