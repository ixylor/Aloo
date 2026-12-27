/// <reference lib="webworker" />
/**
 * Image to text: opens a picture with the browser, then reads its words with the text reader
 * (Tesseract). Nothing leaves the device.
 */
import { serveTasks } from "../../../../../packages/worker-runtime/src/index";
import { toGray, type OcrLanguage } from "../../lib/ocr";
import { loadOcr } from "../../workers/ocr-engine";

export interface ReadRequest { file: Blob; language: OcrLanguage }
/** Sent while language files download (bytes so far in this event). */
export interface DownloadEvent { bytes: number }
export interface ReadReply { text: string; words: number; width: number; height: number; milliseconds: number }

/** ALLOO_OCR_MAX_PIXELS and ALLOO_OCR_MAX_SIDE. */
const maxPixels = 64 * 1024 * 1024;
const maxSide = 32768;

serveTasks<{ read: ReadRequest }>(self as unknown as DedicatedWorkerGlobalScope, {
  read: async ({ file, language }: ReadRequest, { signal, emit }) => {
    const started = performance.now();
    let bitmap: ImageBitmap;
    try {
      bitmap = await createImageBitmap(file);
    } catch {
      throw new Error("This picture could not be opened. Try a JPG, PNG or WebP file.");
    }
    const { width, height } = bitmap;
    if (width > maxSide || height > maxSide || width * height > maxPixels) {
      bitmap.close();
      throw new Error("This picture is larger than 64 megapixels. Crop or resize it first.");
    }
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext("2d", { willReadFrequently: true })!;
    // Transparent parts become white, like paper.
    context.fillStyle = "#fff";
    context.fillRect(0, 0, width, height);
    context.drawImage(bitmap, 0, 0);
    bitmap.close();
    const gray = toGray(context.getImageData(0, 0, width, height).data, width, height);
    canvas.width = canvas.height = 1;
    const reader = await loadOcr(language, signal, (bytes) => { emit({ bytes } satisfies DownloadEvent).catch(() => undefined); });
    signal.throwIfAborted();
    // Photos and screenshots have no set resolution; 300 DPI suits text of a normal size.
    const page = reader.recognize({ width, height, channels: 1, data: gray }, { dpi: 300 });
    return { text: page.text, words: page.words.length, width, height, milliseconds: performance.now() - started } satisfies ReadReply;
  },
});
