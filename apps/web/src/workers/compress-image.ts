/// <reference lib="webworker" />

import { serveTasks } from "../../../../packages/worker-runtime/src/index";
import { compressToTarget } from "../lib/target-size";
import { imageFormats, maxBytes, type CompressRequest, type ImageFormat, type ZipEntry } from "../tools/compress-image/types";

const worker = self as unknown as DedicatedWorkerGlobalScope;

serveTasks<{ compress: CompressRequest; zip: ZipEntry[] }>(worker, {
  async compress({ file, format, targetBytes }, { signal, progress }) {
    if (file.size > maxBytes) throw new Error("Choose an image of 25 MB or less.");
    const start = performance.now();
    const type = format === "same" ? (file.type as ImageFormat) : format;
    if (!imageFormats.includes(type)) {
      throw new Error("Choose JPG, WebP, or PNG to save this image.");
    }

    let bitmap: ImageBitmap;
    try {
      bitmap = await createImageBitmap(file);
    } catch {
      throw new Error("This image could not be opened. Try another image.");
    }
    try {
      if (bitmap.width * bitmap.height > 32_000_000) throw new Error("Choose an image of 32 megapixels or less.");
      const canvas = new OffscreenCanvas(1, 1);
      const context = canvas.getContext("2d", { alpha: type !== "image/jpeg" });
      if (!context) throw new Error("This browser cannot prepare the image. Try another browser.");
      const minScale = Math.min(1, Math.max(.15, 320 / Math.max(bitmap.width, bitmap.height)));
      const dimensions = (scale: number) => {
        const applied = Math.max(scale, minScale);
        return {
          width: Math.max(1, Math.round(bitmap.width * applied)),
          height: Math.max(1, Math.round(bitmap.height * applied)),
        };
      };

      let attempts = 0;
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
        }
        const blob = await canvas.convertToBlob({ type, quality });
        if (blob.type !== type) throw new Error("This browser cannot save that file type. Choose another format.");
        progress(Math.min(95, ++attempts * 5));
        return blob;
      }

      const usesTarget = type !== "image/png";
      const result = usesTarget ? await compressToTarget(encode, { targetBytes })
        : { blob: await encode(1, 1), scale: 1, hitTarget: true };
      return {
        blob: result.blob, ...dimensions(result.scale), hitTarget: result.hitTarget, usesTarget,
        seconds: (performance.now() - start) / 1000,
      };
    } finally {
      bitmap.close();
    }
  },

  async zip(entries) {
    const { zipSync } = await import("fflate");
    const files: Record<string, Uint8Array> = Object.create(null);
    for (const { name, blob } of entries) {
      let unique = name.replace(/[/\\\u0000-\u001f]/g, "_");
      while (Object.hasOwn(files, unique)) unique = "_" + unique;
      files[unique] = new Uint8Array(await blob.arrayBuffer());
    }
    const bytes = zipSync(files, { level: 0 });
    return new Blob([Uint8Array.from(bytes)], { type: "application/zip" });
  },
});
