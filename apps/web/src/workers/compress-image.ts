/// <reference lib="webworker" />

import { serveTasks } from "../../../../packages/worker-runtime/src/index";
import { createEngineLoader } from "../../../../packages/engine-loader/src/index";
import manifest from "../generated/wasm-manifest.json";
import { compressToTarget } from "../lib/target-size";
import { encodeCanvas, openImage, saveImage } from "./image";
import { loadBinary } from "./binary";
import { loadArchive } from "./archive-engine";
import { openPhoto, preparePhoto } from "./photo-for-forms";
import { inspectResize, resize } from "./resize-image";
import { openCrop, saveCrop } from "./crop-image";
import { openTurnPreview, saveTurn, type TurnRequest } from "./rotate-flip-image";
import type { AdjustRequest } from "./adjust-image";
import type { WatermarkRequest, WatermarkSettings } from "./watermark-image";
import type { Adjustments } from "../lib/adjust";
import type { CropRect } from "../tools/shared/crop-frame";
import type { ResizeRequest } from "../tools/resize-image/settings";
import type { PhotoRequest } from "../tools/photo-for-forms/settings";
import { chooseJpegEncoder } from "../lib/jpeg-encoder";
import { imageFormats, maxBytes, type CompressRequest, type ImageFormat, type ZipEntry } from "../tools/compress-image/types";

const worker = self as unknown as DedicatedWorkerGlobalScope;
const engines = createEngineLoader();
function loadJpeg(signal: AbortSignal) {
  return engines.load("image", async ({ signal }) => {
    const { createJpegEngine } = await import("../../../../engines/image/js/jpeg");
    const response = await fetch(manifest.image, { signal });
    if (!response.ok) throw new Error("The JPG encoder could not be loaded.");
    return createJpegEngine(await response.arrayBuffer());
  }, { signal });
}

serveTasks<{
  compress: CompressRequest; zip: ZipEntry[]; openPhoto: File; preparePhoto: PhotoRequest;
  inspectResize: File; resize: ResizeRequest;
  openCrop: File; saveCrop: CropRect;
  openTurnPreview: File; saveTurn: TurnRequest;
  openAdjustPreview: File; previewAdjustment: Adjustments; saveAdjustment: AdjustRequest;
  openWatermarkPreview: File; previewWatermark: WatermarkSettings; saveWatermark: WatermarkRequest;
  convert: { file: File; type: ImageFormat | "image/avif" };
  removeDetails: File;
}>(worker, {
  openPhoto,
  preparePhoto,
  inspectResize,
  resize,
  openCrop,
  saveCrop,
  openTurnPreview,
  saveTurn,
  async openAdjustPreview(file, context) {
    return (await import("./adjust-image")).openAdjustPreview(file, context);
  },
  async previewAdjustment(settings) {
    return (await import("./adjust-image")).previewAdjustment(settings);
  },
  async saveAdjustment(request, context) {
    return (await import("./adjust-image")).saveAdjustment(request, context);
  },
  async openWatermarkPreview(file, context) {
    return (await import("./watermark-image")).openWatermarkPreview(file, context);
  },
  async previewWatermark(settings, context) {
    return (await import("./watermark-image")).previewWatermark(settings, context);
  },
  async saveWatermark(request, context) {
    return (await import("./watermark-image")).saveWatermark(request, context);
  },

  async convert({ file, type }, { signal }) {
    const bitmap = await openImage(file, signal);
    try {
      return await saveImage(bitmap, type, bitmap.width, bitmap.height);
    } finally {
      bitmap.close();
    }
  },

  async removeDetails(file, { signal }) {
    if (file.size > maxBytes) throw new Error("Choose a photo of 25 MB or less.");
    const [engine, input] = await Promise.all([loadBinary(signal), file.arrayBuffer()]);
    signal.throwIfAborted();
    const result = engine.photoDetails(new Uint8Array(input), true);
    if (!result?.bytes) throw new Error("This photo could not be read. Try a JPG, PNG, or WebP photo.");
    const type = result.bytes[0] === 0xff ? "image/jpeg" : result.bytes[0] === 0x89 ? "image/png" : "image/webp";
    return { blob: new Blob([result.bytes], { type }), details: result.details };
  },

  async compress({ file, format, targetBytes }, { signal, progress }) {
    const start = performance.now();
    const type = format === "same" ? (file.type as ImageFormat) : format;
    if (!imageFormats.includes(type)) {
      throw new Error("Choose JPG, WebP, or PNG to save this image.");
    }

    const bitmap = await openImage(file, signal);
    try {
      const canvas = new OffscreenCanvas(1, 1);
      const context = canvas.getContext("2d", { alpha: type !== "image/jpeg" });
      if (!context) throw new Error("This browser cannot prepare the image. Try another browser.");
      const minScale = Math.min(1, Math.max(.15, 320 / Math.max(bitmap.width, bitmap.height)));
      const dimensions = (scale: number) => {
        return {
          width: Math.max(1, Math.round(bitmap.width * scale)),
          height: Math.max(1, Math.round(bitmap.height * scale)),
        };
      };

      let attempts = 0;
      let pixels: ImageData | undefined;
      let jpeg: Awaited<ReturnType<typeof loadJpeg>> | undefined;
      let jpegFailed = false;
      async function encode(quality: number, scale: number) {
        signal.throwIfAborted();
        const { width, height } = dimensions(scale);
        if (!attempts || canvas.width !== width || canvas.height !== height) {
          canvas.width = width;
          canvas.height = height;
          if (type === "image/jpeg") {
            context!.fillStyle = "#fff";
            context!.fillRect(0, 0, width, height);
          }
          context!.drawImage(bitmap, 0, 0, width, height);
          pixels = undefined;
        }
        let blob: Blob | undefined;
        if (type === "image/jpeg" && !jpegFailed && width <= 16384 && height <= 16384 &&
            chooseJpegEncoder(targetBytes, width, height) === "mozjpeg") {
          try {
            jpeg ??= await loadJpeg(signal);
            signal.throwIfAborted();
            pixels ??= context!.getImageData(0, 0, width, height);
            const encoded = jpeg.encode(pixels.data, width, height, Math.max(1, Math.round(quality * 100)));
            blob = new Blob([encoded], { type });
            // Let the worker receive cancellation and post progress between trials.
            await new Promise<void>((resolve) => setTimeout(resolve, 0));
          } catch {
            signal.throwIfAborted();
            jpegFailed = true;
            pixels = undefined;
          }
        }
        blob ??= await encodeCanvas(canvas, type, quality);
        progress(Math.min(95, ++attempts * 5));
        return blob;
      }

      const usesTarget = type !== "image/png";
      // Never hand back a bigger file, but only when the format stays the same:
      // if the user asked for a different format, they get that format.
      const sameFormat = type === file.type || (type === "image/jpeg" && file.type === "image/jpg");
      let result;
      if (usesTarget) {
        result = await compressToTarget(encode, { targetBytes, originalBytes: sameFormat ? file : undefined, minScale, dimensions });
      } else {
        const encoded = await encode(1, 1);
        const keptOriginal = sameFormat && encoded.size >= file.size;
        result = { blob: keptOriginal ? file : encoded, scale: 1, hitTarget: true, keptOriginal };
      }
      return {
        blob: result.blob, ...dimensions(result.scale), hitTarget: result.hitTarget, usesTarget,
        keptOriginal: result.keptOriginal,
        seconds: (performance.now() - start) / 1000,
      };
    } finally {
      bitmap.close();
    }
  },

  async zip(entries, { signal }) {
    // Pictures are already compressed, so they are stored as they are. Names stay flat.
    const engine = await loadArchive(signal);
    const inputs = entries.map(({ name, blob }) => ({ path: name.replace(/[/\\]/g, "_"), file: blob }));
    return (await engine.zip(inputs, "store", { signal })).blob;
  },
});
