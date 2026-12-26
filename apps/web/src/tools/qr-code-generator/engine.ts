import { createEngineLoader } from "../../../../../packages/engine-loader/src/index";
import manifest from "../../generated/wasm-manifest.json";
import { createQrEngine } from "../../../../../engines/qr/js/qr";

const engines = createEngineLoader();

/** Fetches and starts the QR engine once; later calls reuse it. */
export function loadQrEngine() {
  return engines.load("qr", async ({ signal }) => {
    const response = await fetch(manifest.qr, { signal });
    if (!response.ok) throw new Error(`The QR engine could not be loaded (HTTP ${response.status}).`);
    return createQrEngine(await response.arrayBuffer());
  });
}
