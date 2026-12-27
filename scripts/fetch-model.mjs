// Fetches the MODNet person-matting model and copies the ONNX Runtime files it needs into
// apps/web/public/models/ under content-hashed names, then writes
// apps/web/src/generated/model-manifest.json. Nothing here is loaded by a page until the
// person asks for it (Remove image background → Automatic for people → Find the person).
import { download as downloadWithRetry } from "./download.mjs";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";
import { root } from "./zig.mjs";

// Pinned to one commit of https://huggingface.co/Xenova/modnet (Apache-2.0).
export const model = {
  name: "modnet",
  revision: "fa2fa546052fba4c08921230a26cc69a333fca12",
  file: "onnx/model_fp16.onnx",
  bytes: 12_984_781,
  sha256: "25f165da9bfd30830a575f1f0490f1acd995975cb349bc02f3d79332e1fe5cf6",
};
model.url = `https://huggingface.co/Xenova/modnet/resolve/${model.revision}/${model.file}`;

/** Cloudflare Pages serves files up to 25 MiB; keep every part well under that. */
export const maxPart = 20 * 1024 * 1024;

const cacheDir = join(root, "build", "models");
const publicDir = join(root, "apps/web/public/models");
const manifestFile = join(root, "apps/web/src/generated/model-manifest.json");
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

/** Splits bytes into parts of at most `size` bytes. */
export function splitParts(bytes, size = maxPart) {
  const parts = [];
  for (let start = 0; start < bytes.length; start += size) parts.push(bytes.subarray(start, start + size));
  return parts;
}

async function download() {
  const cached = join(cacheDir, `${model.name}-${model.sha256.slice(0, 16)}.onnx`);
  if (existsSync(cached) && sha256(readFileSync(cached)) === model.sha256) return readFileSync(cached);
  const response = await downloadWithRetry(model.url, { timeoutMs: 300_000 });
  if (!response.ok) throw new Error(`MODNet download failed (HTTP ${response.status}).`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length !== model.bytes || sha256(bytes) !== model.sha256) {
    throw new Error("MODNet model checksum does not match.");
  }
  mkdirSync(cacheDir, { recursive: true });
  writeFileSync(`${cached}.tmp`, bytes);
  renameSync(`${cached}.tmp`, cached);
  return bytes;
}

export async function fetchModel() {
  const bytes = await download();
  const require = createRequire(join(root, "apps/web/package.json"));
  const ortDir = dirname(dirname(require.resolve("onnxruntime-web/ort-wasm-simd-threaded.wasm")));
  const ortVersion = JSON.parse(readFileSync(join(ortDir, "package.json"), "utf8")).version;
  const outputs = new Set();
  mkdirSync(publicDir, { recursive: true });
  const put = (name, ext, data) => {
    const filename = `${name}.${sha256(data).slice(0, 16)}${ext}`;
    const target = join(publicDir, filename);
    if (!existsSync(target) || sha256(readFileSync(target)) !== sha256(data)) writeFileSync(target, data);
    outputs.add(filename);
    return `/models/${filename}`;
  };

  const parts = splitParts(bytes).map((part, index) => ({
    url: put(`${model.name}-${index}`, ".onnx", part), bytes: part.length, sha256: sha256(part),
  }));

  /** One way to run the model: the ONNX Runtime module and its WebAssembly, stored gzipped. */
  const runtime = (bundle, wasm) => {
    const binary = readFileSync(join(ortDir, "dist", wasm));
    const packed = gzipSync(binary, { level: 9 });
    if (packed.length > maxPart) throw new Error(`${wasm} is too large to serve as one file.`);
    return {
      module: put(bundle.replace(/\.min\.mjs$/, "").replaceAll(".", "-"), ".mjs", readFileSync(join(ortDir, "dist", bundle))),
      wasm: { url: put(wasm.replace(/\.wasm$/, "").replaceAll(".", "-"), ".bin", packed), bytes: packed.length, sha256: sha256(binary) },
    };
  };

  const manifest = {
    version: `${model.name}-${model.sha256.slice(0, 12)}-ort-${ortVersion}`,
    model: { name: model.name, bytes: bytes.length, sha256: model.sha256, parts },
    // The processor path: SIMD WebAssembly (threads only when the page is cross-origin isolated).
    cpu: runtime("ort.wasm.bundle.min.mjs", "ort-wasm-simd-threaded.wasm"),
    // The graphics chip path: WebGPU, built with JavaScript promise integration (smaller file).
    gpu: runtime("ort.jspi.bundle.min.mjs", "ort-wasm-simd-threaded.jspi.wasm"),
  };
  mkdirSync(dirname(manifestFile), { recursive: true });
  writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + "\n");
  // Folders (such as ocr/, written by scripts/fetch-ocr-models.mjs) are left alone.
  for (const entry of readdirSync(publicDir, { withFileTypes: true })) {
    if (entry.isFile() && !outputs.has(entry.name)) unlinkSync(join(publicDir, entry.name));
  }
  return manifest;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const manifest = await fetchModel();
  console.log(JSON.stringify(manifest, null, 2));
}
