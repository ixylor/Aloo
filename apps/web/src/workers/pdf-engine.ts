import { createEngineLoader } from "../../../../packages/engine-loader/src/index";
import manifest from "../generated/wasm-manifest.json";

const engines = createEngineLoader();

export function loadPdf(signal: AbortSignal) {
  return engines.load("pdf", async ({ signal }) => {
    const { createPdfEngine } = await import("../../../../engines/pdf/js/pdf");
    const response = await fetch(manifest.pdf, { signal });
    if (!response.ok) throw new Error("The PDF tool could not be loaded. Check your connection and try again.");
    return createPdfEngine(await response.arrayBuffer());
  }, { signal });
}
