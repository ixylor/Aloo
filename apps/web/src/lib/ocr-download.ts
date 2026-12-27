/** The text reader's downloads, for the size notice on a page (no engine code here). */
import manifest from "../generated/ocr-manifest.json";
import { ocrLanguages, type OcrLanguage } from "./ocr";

type LanguageFile = { url: string; bytes: number };
const files = manifest.languages as Record<string, LanguageFile>;

/** The Cache API name the language files are kept under. */
export const ocrCache = `alloo-ocr-${manifest.version}`;

/** Bytes to download for a language choice: its language files and the reader itself. */
export function downloadBytes(language: OcrLanguage) {
  const engine = (manifest as { engine?: { bytes: number } }).engine?.bytes ?? 0;
  return engine + ocrLanguages[language].files.reduce((sum, name) => sum + (files[name]?.bytes ?? 0), 0);
}

/** True when the language files for this choice are already kept on this device. */
export async function languageFilesReady(language: OcrLanguage) {
  try {
    if (!(await caches.has(ocrCache))) return false;
    const cache = await caches.open(ocrCache);
    const hits = await Promise.all(ocrLanguages[language].files.map((name) => {
      const file = files[name];
      return file ? cache.match(file.url) : undefined;
    }));
    return hits.every(Boolean);
  } catch {
    return false;
  }
}

/** The notice shown before anything is downloaded. */
export function downloadNotice(language: OcrLanguage) {
  const megabytes = downloadBytes(language) / 1_000_000;
  const size = megabytes < 10 ? megabytes.toFixed(1) : String(Math.round(megabytes));
  return `The first time, reading ${ocrLanguages[language].label} text downloads about ${size} MB. After that it works offline.`;
}
