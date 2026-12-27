import manifest from "../generated/model-manifest.json";
import { megabytes } from "./person-matte";

export const personCache = `alloo-model-${manifest.version}`;

// Use the larger download, including the small runtime module.
const bytes = manifest.model.bytes + Math.max(manifest.cpu.wasm.bytes, manifest.gpu.wasm.bytes) + 130_000;
export const personDownloadNote = `This downloads ${megabytes(bytes)} once, then works offline.`;

export async function personFilesReady() {
  try {
    if (!(await caches.has(personCache))) return false;
    const cache = await caches.open(personCache);
    const [cpu, gpu, ...parts] = await Promise.all([
      cache.match(manifest.cpu.wasm.url), cache.match(manifest.gpu.wasm.url),
      ...manifest.model.parts.map(({ url }) => cache.match(url)),
    ]);
    return Boolean((cpu || gpu) && parts.every(Boolean));
  } catch {
    return false;
  }
}
