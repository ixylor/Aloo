/// <reference lib="webworker" />
import { serveTasks, type TaskContext } from "../../../../packages/worker-runtime/src/index";
import { joinPlan, splitGrid, type JoinOptions, type PhotoShape, type SplitOptions } from "../lib/picture-cuts";
import type { CropRect } from "../tools/shared/crop-frame";
import type { ZipEntry } from "../tools/compress-image/types";
import { drawImagePreview, imagePreview, openEditableImage, openImage, saveEditedImage, saveImageCanvas } from "./image";
import { previewPhoto, serial } from "./photo-tasks";

export type SplitRequest = SplitOptions & { file: File };
export type SplitResult = { parts: Blob[]; preview: Blob; width: number; height: number; extension: string };
export type JoinRequest = JoinOptions & {
  photos: { file: File; width: number; height: number }[];
  colour: string;
  type: "image/jpeg" | "image/png";
};
export type ShapeRequest = {
  file: File;
  shape: PhotoShape;
  corners: "clear" | "white" | "black";
  roundness: number;
  box: CropRect;
};
export type CutResult = { blob: Blob; preview: Blob; width: number; height: number; smaller?: boolean };

async function splitPicture({ file, ...options }: SplitRequest, { signal, progress }: TaskContext): Promise<SplitResult> {
  const { bitmap, type } = await openEditableImage(file, signal);
  try {
    const grid = splitGrid(bitmap.width, bitmap.height, options);
    const { canvas, context } = drawImagePreview(bitmap, "image/png");
    const sx = canvas.width / bitmap.width;
    const sy = canvas.height / bitmap.height;
    context.textAlign = "center";
    context.textBaseline = "middle";
    for (const [index, box] of grid.entries()) {
      const x = box.x * sx;
      const y = box.y * sy;
      const w = box.width * sx;
      const h = box.height * sy;
      const font = Math.min(18, w / 3, h / 2);
      context.strokeStyle = "#1a1b4b";
      context.lineWidth = 3;
      context.strokeRect(x, y, w, h);
      context.strokeStyle = "#fff";
      context.lineWidth = 1;
      context.strokeRect(x, y, w, h);
      context.font = `bold ${font}px sans-serif`;
      context.lineWidth = 3;
      context.strokeStyle = "#1a1b4b";
      context.fillStyle = "#fff";
      context.strokeText(String(index + 1), x + w / 2, y + h / 2);
      context.fillText(String(index + 1), x + w / 2, y + h / 2);
    }
    const preview = await saveImageCanvas(canvas, "image/png");
    const parts: Blob[] = [];
    for (const box of grid) {
      signal.throwIfAborted();
      parts.push(await saveEditedImage(bitmap, type, box.width, box.height, box));
      progress(parts.length / grid.length);
    }
    return {
      parts, preview, extension: type === "jpeg" ? "jpg" : type,
      width: Math.max(...grid.map((part) => part.width)),
      height: Math.max(...grid.map((part) => part.height)),
    };
  } finally {
    bitmap.close();
  }
}

async function joinPictures({ photos, colour, type, ...options }: JoinRequest, { signal, progress }: TaskContext): Promise<CutResult> {
  const { width, height, places, smaller } = joinPlan(photos, options);
  const canvas = new OffscreenCanvas(width, height);
  try {
    const context = canvas.getContext("2d", { alpha: type !== "image/jpeg" });
    if (!context) throw new Error("This browser cannot prepare an image of this size.");
    context.imageSmoothingQuality = "high";
    context.fillStyle = colour;
    for (const [index, place] of places.entries()) {
      if (index > 0) {
        const previous = places[index - 1];
        if (options.direction === "across") {
          const x = previous.x + previous.width;
          context.fillRect(x, 0, place.x - x, height);
        } else {
          const y = previous.y + previous.height;
          context.fillRect(0, y, width, place.y - y);
        }
      }
      const bitmap = await openImage(photos[index].file, signal);
      try {
        const { x, y, width, height } = place;
        if (type === "image/jpeg") {
          context.fillStyle = "#fff";
          context.fillRect(x, y, width, height);
          context.fillStyle = colour;
        }
        context.drawImage(bitmap, x, y, width, height);
      } finally {
        bitmap.close();
      }
      progress((index + 1) / (photos.length + 1));
    }
    const { blob: preview } = await imagePreview(canvas, type);
    signal.throwIfAborted();
    return { blob: await saveImageCanvas(canvas, type), preview, width, height, smaller };
  } finally {
    canvas.width = canvas.height = 1;
  }
}

function shapePath(context: OffscreenCanvasRenderingContext2D, shape: PhotoShape, width: number, height: number, roundness: number) {
  context.beginPath();
  switch (shape) {
    case "circle":
    case "oval":
      context.ellipse(width / 2, height / 2, width / 2, height / 2, 0, 0, Math.PI * 2);
      break;
    case "rounded":
      context.roundRect(0, 0, width, height, Math.min(width, height) * roundness / 100);
      break;
    case "heart":
      context.moveTo(width * .5, height * .97);
      context.bezierCurveTo(width * .41, height * .87, 0, height * .62, 0, height * .33);
      context.bezierCurveTo(0, height * .06, width * .33, -height * .06, width * .5, height * .22);
      context.bezierCurveTo(width * .67, -height * .06, width, height * .06, width, height * .33);
      context.bezierCurveTo(width, height * .62, width * .59, height * .87, width * .5, height * .97);
      break;
    case "star":
      for (let point = 0; point < 10; point++) {
        const angle = point * Math.PI / 5 - Math.PI / 2;
        const radius = point % 2 === 0 ? .5 : .22;
        context.lineTo(width * (.5 + Math.cos(angle) * radius), height * (.5 + Math.sin(angle) * radius));
      }
      break;
  }
  context.closePath();
}

async function shapePicture({ file, shape, corners, roundness, box }: ShapeRequest, { signal }: TaskContext): Promise<CutResult> {
  const bitmap = await openImage(file, signal);
  const { x, y, width, height } = box;
  let canvas: OffscreenCanvas | undefined;
  try {
    if (![x, y, width, height].every(Number.isInteger) || x < 0 || y < 0 || width < 1 || height < 1
      || x + width > bitmap.width || y + height > bitmap.height) {
      throw new Error("Choose a part inside the photo.");
    }
    canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("This browser cannot prepare an image of this size.");
    if (corners !== "clear") {
      context.fillStyle = corners;
      context.fillRect(0, 0, width, height);
    }
    shapePath(context, shape, width, height, roundness);
    context.clip();
    context.drawImage(bitmap, x, y, width, height, 0, 0, width, height);
    const { blob: preview } = await imagePreview(canvas, "image/png");
    signal.throwIfAborted();
    return { blob: await saveImageCanvas(canvas, "image/png"), preview, width, height };
  } finally {
    bitmap.close();
    if (canvas) canvas.width = canvas.height = 1;
  }
}

serveTasks<{
  preview: File; split: SplitRequest; join: JoinRequest; shape: ShapeRequest; zip: ZipEntry[];
}>(self as unknown as DedicatedWorkerGlobalScope, {
  preview: serial(previewPhoto),
  split: serial(splitPicture),
  join: serial(joinPictures),
  shape: serial(shapePicture),
  async zip(entries, { signal }) {
    return (await import("./archive-engine")).zipImages(entries, signal);
  },
});
