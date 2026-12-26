import { createEngineLoader } from "../../../../packages/engine-loader/src/index";
import manifest from "../generated/wasm-manifest.json";

const engines = createEngineLoader();

/** Loads the mask engine once per worker, on first use. */
export function loadMask(signal: AbortSignal) {
  return engines.load("mask", async ({ signal }) => {
    const { createMaskEngine } = await import("../../../../engines/mask/js/mask");
    const response = await fetch(manifest.mask, { signal });
    if (!response.ok) throw new Error("The background remover could not be loaded. Check your connection and try again.");
    return createMaskEngine(await response.arrayBuffer());
  }, { signal });
}
