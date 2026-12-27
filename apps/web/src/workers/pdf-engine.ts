import { createEngineLoader } from "../../../../packages/engine-loader/src/index";
import manifest from "../generated/wasm-manifest.json";
import type { PageBox } from "../lib/pdf-layout";

const engines = createEngineLoader();

export function loadPdf(signal: AbortSignal) {
  return engines.load("pdf", async ({ signal }) => {
    const { createPdfEngine } = await import("../../../../engines/pdf/js/pdf");
    const response = await fetch(manifest.pdf, { signal });
    if (!response.ok) throw new Error("The PDF tool could not be loaded. Check your connection and try again.");
    return createPdfEngine(await response.arrayBuffer());
  }, { signal });
}

export async function jpegPagesToPdf(pages: Iterable<{ jpeg: Blob; box: PageBox }>, signal: AbortSignal, imageError: string) {
  const engine = await loadPdf(signal);
  signal.throwIfAborted();
  const pdf = engine.createDocument();
  for (const { jpeg, box } of pages) {
    const info = await engine.readJpeg(jpeg);
    signal.throwIfAborted();
    if (typeof info === "number") throw new Error(imageError);
    pdf.addJpeg(jpeg, info, box);
  }
  return pdf.finish();
}
