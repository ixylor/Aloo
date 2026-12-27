/// <reference lib="webworker" />
/**
 * The text reader (engines/ocr) for use inside a worker (OCR PDF, Image to text). The engine
 * and the language files load on first use only. Language files come from this site, are kept
 * in the Cache API under a versioned name and are checked with SHA-256 every time before use.
 */
import { createEngineLoader } from "../../../../packages/engine-loader/src/index";
import wasmManifest from "../generated/wasm-manifest.json";
import ocrManifest from "../generated/ocr-manifest.json";
import type { OcrEngine } from "../../../../engines/ocr/js/ocr";
import { ocrLanguages, type OcrLanguage } from "../lib/ocr";
import { ocrCache } from "../lib/ocr-download";

type LanguageFile = { url: string; bytes: number; size: number; sha256: string };
const files = ocrManifest.languages as Record<string, LanguageFile>;

const engines = createEngineLoader();
let readyFor: OcrLanguage | undefined;

export class OcrUnavailable extends Error {}

async function sha256Hex(bytes: Uint8Array) {
  const digest = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** The file as stored is gzipped; a server may already have unpacked it. */
async function unpack(bytes: Uint8Array, sha256: string) {
  let plain = bytes;
  if (bytes.length > 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
    try {
      plain = new Uint8Array(await new Response(new Blob([bytes as BlobPart]).stream()
        .pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
    } catch {
      return undefined;
    }
  }
  return (await sha256Hex(plain)) === sha256 ? plain : undefined;
}

async function openCache() {
  try {
    const cache = await caches.open(ocrCache);
    // Older versions of the language files are no longer needed.
    for (const name of await caches.keys()) {
      if (name.startsWith("alloo-ocr-") && name !== ocrCache) await caches.delete(name);
    }
    return cache;
  } catch {
    return undefined;
  }
}

/** One language file: from the cache when it is there and intact, else downloaded and kept. */
async function languageFile(cache: Cache | undefined, file: LanguageFile, signal: AbortSignal, onBytes: (count: number) => void) {
  const kept = await cache?.match(file.url).catch(() => undefined);
  if (kept) {
    const ready = await unpack(new Uint8Array(await kept.arrayBuffer()), file.sha256);
    if (ready) {
      onBytes(file.bytes);
      return ready;
    }
    await cache?.delete(file.url).catch(() => undefined);
  }
  let response: Response;
  try {
    response = await fetch(file.url, { signal, cache: "no-cache" });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new OcrUnavailable("The language files could not be downloaded. Check your connection and try again.");
  }
  if (!response.ok || !response.body) {
    throw new OcrUnavailable("The language files could not be downloaded. Check your connection and try again.");
  }
  const chunks: Uint8Array[] = [];
  let length = 0;
  const reader = response.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    length += value.length;
    onBytes(value.length);
  }
  const bytes = new Uint8Array(length);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.length;
  }
  const ready = await unpack(bytes, file.sha256);
  if (!ready) throw new OcrUnavailable("The language files did not download correctly. Try again.");
  await cache?.put(file.url, new Response(bytes)).catch(() => undefined);
  return ready;
}

function loadEngine(signal: AbortSignal) {
  return engines.load("ocr", async ({ signal }) => {
    const { createOcrEngine } = await import("../../../../engines/ocr/js/ocr");
    const url = (wasmManifest as Record<string, string>).ocr;
    let response: Response;
    try {
      response = await fetch(url!, { signal });
    } catch (error) {
      if (signal.aborted) throw error;
      throw new OcrUnavailable("The text reader could not be loaded. Check your connection and try again.");
    }
    if (!response.ok) throw new OcrUnavailable("The text reader could not be loaded. Check your connection and try again.");
    return createOcrEngine(await response.arrayBuffer());
  }, { signal });
}

/**
 * The reader set up for `language`, downloading what is missing. `onBytes` counts the language
 * file bytes as they arrive (or are read from the cache).
 */
export async function loadOcr(language: OcrLanguage, signal: AbortSignal, onBytes: (count: number) => void = () => {}): Promise<OcrEngine> {
  const engine = await loadEngine(signal);
  if (readyFor === language) return engine;
  const cache = await openCache();
  const models: Record<string, Uint8Array> = {};
  for (const name of ocrLanguages[language].files) {
    signal.throwIfAborted();
    const file = files[name];
    if (!file) throw new OcrUnavailable("The language files could not be found. Reload the page and try again.");
    models[name] = await languageFile(cache, file, signal, onBytes);
  }
  signal.throwIfAborted();
  readyFor = undefined;
  engine.init(language, models);
  readyFor = language;
  return engine;
}

/** Bytes downloaded (at most) for a language choice: its language files, gzipped. */
export const languageBytes = (language: OcrLanguage) =>
  ocrLanguages[language].files.reduce((sum, name) => sum + (files[name]?.bytes ?? 0), 0);
