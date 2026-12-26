import { createEngineLoader } from "../../../../packages/engine-loader/src/index";
import manifest from "../generated/wasm-manifest.json";

const engines = createEngineLoader();

/** Loads the binary engine once per worker, on first use. */
export function loadBinary(signal: AbortSignal) {
  return engines.load("binary", async ({ signal }) => {
    const { createBinaryEngine } = await import("../../../../engines/binary/js/binary");
    const response = await fetch(manifest.binary, { signal });
    if (!response.ok) throw new Error("The file reader could not be loaded. Check your connection and try again.");
    return createBinaryEngine(await response.arrayBuffer());
  }, { signal });
}
