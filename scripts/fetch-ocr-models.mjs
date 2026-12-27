// Fetches the text reader's language files (Tesseract's "fast" LSTM models, Apache-2.0) and
// writes them gzipped to apps/web/public/models/ocr/ under content-hashed names, then writes
// apps/web/src/generated/ocr-manifest.json. A page downloads them only after the person starts
// reading text, and keeps them in the Cache API.
import { download } from "./download.mjs";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";
import { root } from "./zig.mjs";

// Pinned to one commit of https://github.com/tesseract-ocr/tessdata_fast.
const revision = "87416418657359cb625c412a48b6e1d6d41c29bd";
export const ocrModels = {
  eng: { bytes: 4_113_088, sha256: "7d4322bd2a7749724879683fc3912cb542f19906c83bcc1a52132556427170b2" },
  hin: { bytes: 1_122_751, sha256: "4c73ffc59d497c186b19d1e90f5d721d678ea6b2e277b719bee4e2af12271825" },
};

const cacheDir = join(root, "build", "models");
const publicDir = join(root, "apps/web/public/models/ocr");
const manifestFile = join(root, "apps/web/src/generated/ocr-manifest.json");
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

/** One language file, from the local cache or the pinned commit, checked against its SHA-256. */
export async function ocrModel(name) {
  const model = ocrModels[name];
  const cached = join(cacheDir, `${name}-${model.sha256.slice(0, 16)}.traineddata`);
  if (existsSync(cached)) {
    const bytes = readFileSync(cached);
    if (sha256(bytes) === model.sha256) return bytes;
  }
  const url = `https://raw.githubusercontent.com/tesseract-ocr/tessdata_fast/${revision}/${name}.traineddata`;
  const response = await download(url, { timeoutMs: 300_000 });
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length !== model.bytes || sha256(bytes) !== model.sha256) {
    throw new Error(`The ${name} language file checksum does not match.`);
  }
  mkdirSync(cacheDir, { recursive: true });
  writeFileSync(`${cached}.tmp`, bytes);
  renameSync(`${cached}.tmp`, cached);
  return bytes;
}

export async function fetchOcrModels() {
  mkdirSync(publicDir, { recursive: true });
  const outputs = new Set();
  const languages = {};
  for (const name of Object.keys(ocrModels)) {
    const bytes = await ocrModel(name);
    const packed = gzipSync(bytes, { level: 9 });
    const filename = `${name}.${ocrModels[name].sha256.slice(0, 16)}.bin`;
    const target = join(publicDir, filename);
    if (!existsSync(target) || !readFileSync(target).equals(packed)) writeFileSync(target, packed);
    outputs.add(filename);
    languages[name] = {
      url: `/models/ocr/${filename}`, bytes: packed.length, size: bytes.length, sha256: ocrModels[name].sha256,
    };
  }
  // The reader itself, as sent gzipped, for the size notice (when it has been built).
  const wasm = join(root, "engines/ocr/build/ocr.wasm");
  const engine = existsSync(wasm) ? { bytes: gzipSync(readFileSync(wasm), { level: 9 }).length } : undefined;
  const manifest = { version: `tessdata-fast-${revision.slice(0, 12)}`, languages, ...(engine ? { engine } : {}) };
  mkdirSync(dirname(manifestFile), { recursive: true });
  writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + "\n");
  for (const filename of readdirSync(publicDir)) if (!outputs.has(filename)) unlinkSync(join(publicDir, filename));
  return manifest;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  console.log(JSON.stringify(await fetchOcrModels(), null, 2));
}
