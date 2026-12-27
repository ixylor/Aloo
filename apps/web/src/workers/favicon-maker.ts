/// <reference lib="webworker" />

import { serveTasks, type TaskContext } from "../../../../packages/worker-runtime/src/index";
import { makeIco } from "../lib/ico";
import type { ZipEntry } from "../tools/compress-image/types";
import { previewSizes, type FaviconRequest, type FaviconResult } from "../tools/favicon-maker/types";
import { zipImages } from "./archive-engine";
import { openImage, resizeCanvas, saveImageCanvas } from "./image";
import { serial } from "./photo-tasks";

async function drawIcon(bitmap: ImageBitmap, size: number, { fit, shape, background }: FaviconRequest) {
  const scale = fit === "fill" ? Math.max(size / bitmap.width, size / bitmap.height)
    : Math.min(size / bitmap.width, size / bitmap.height);
  const width = Math.min(size, Math.max(1, Math.round(bitmap.width * scale)));
  const height = Math.min(size, Math.max(1, Math.round(bitmap.height * scale)));
  const crop = fit === "fill" ? {
    x: (bitmap.width - size / scale) / 2, y: (bitmap.height - size / scale) / 2,
    width: size / scale, height: size / scale,
  } : undefined;
  const resized = resizeCanvas(bitmap, width, height, true, crop).canvas;
  const canvas = new OffscreenCanvas(size, size);
  try {
    const context = canvas.getContext("2d");
    if (!context) throw new Error("This browser cannot prepare the icon.");
    if (size === 180) {
      context.fillStyle = background ?? "#ffffff";
      context.fillRect(0, 0, size, size);
    }
    if (shape !== "square") {
      context.beginPath();
      if (shape === "circle") context.arc(size / 2, size / 2, size / 2, 0, 2 * Math.PI);
      else context.roundRect(0, 0, size, size, size / 5);
      context.clip();
    }
    if (background && size !== 180) {
      context.fillStyle = background;
      context.fillRect(0, 0, size, size);
    }
    context.drawImage(resized, Math.floor((size - width) / 2), Math.floor((size - height) / 2));
    return await saveImageCanvas(canvas, "image/png");
  } finally {
    resized.width = resized.height = 1;
    canvas.width = canvas.height = 1;
  }
}

async function render(request: FaviconRequest, { signal }: TaskContext): Promise<FaviconResult> {
  const bitmap = await openImage(request.file, signal);
  try {
    const icons: Blob[] = [];
    for (const size of [...previewSizes, 192, 512]) {
      signal.throwIfAborted();
      icons.push(await drawIcon(bitmap, size, request));
    }
    const pictures = await Promise.all(previewSizes.slice(0, 3).map(async (size, index) => ({
      size, png: new Uint8Array(await icons[index].arrayBuffer()),
    })));
    return {
      small: Math.min(bitmap.width, bitmap.height) < 180,
      ico: new Blob([makeIco(pictures)], { type: "image/x-icon" }),
      previews: icons.slice(0, previewSizes.length),
      webIcons: icons.slice(previewSizes.length),
    };
  } finally {
    bitmap.close();
  }
}

serveTasks<{ render: FaviconRequest; zip: ZipEntry[] }>(self as unknown as DedicatedWorkerGlobalScope, {
  render: serial(render),
  zip: serial((entries: ZipEntry[], { signal }) => zipImages(entries, signal)),
});
