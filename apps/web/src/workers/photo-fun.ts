/// <reference lib="webworker" />
import { serveTasks, type TaskContext } from "../../../../packages/worker-runtime/src/index";
import { blurPixels, containBox, socialSizes, wrapText } from "../lib/photo-fun";
import { cropRect, type Position } from "../tools/shared/crop-frame";
import { decodeImage, drawImagePreview, imagePreview, openImage, saveImageCanvas } from "./image";
import type { PersonMask } from "./photo-cutout";
import { previewPhoto, serial } from "./photo-tasks";

export interface MemeRequest {
  file: File;
  top: string;
  bottom: string;
  above: boolean;
  size: number;
  colour: string;
}

export interface SocialRequest {
  file: File;
  size: string;
  space: string;
  colour: string;
  position: Position;
}

export interface BlurRequest { file: File; person: PersonMask; softness: number }

export interface PictureOutput {
  blob: Blob;
  preview: Blob;
  width: number;
  height: number;
}

type PictureType = "image/jpeg" | "image/png";

async function savePicture(canvas: OffscreenCanvas, type: PictureType, signal: AbortSignal): Promise<PictureOutput> {
  const { width, height, blob: preview } = await imagePreview(canvas, type);
  signal.throwIfAborted();
  return { width, height, preview, blob: await saveImageCanvas(canvas, type) };
}

function pictureContext(canvas: OffscreenCanvas, type: PictureType) {
  const draw = canvas.getContext("2d", { alpha: type === "image/png" });
  if (!draw) throw new Error("This browser cannot prepare a picture of this size.");
  draw.imageSmoothingQuality = "high";
  if (type === "image/jpeg") {
    draw.fillStyle = "#fff";
    draw.fillRect(0, 0, canvas.width, canvas.height);
  }
  return draw;
}

function memeFont(size: number) {
  return `bold ${size}px system-ui, "Nirmala UI", "Kohinoor Devanagari", "Noto Sans Devanagari", Mangal, sans-serif`;
}

function memeLayout(draw: OffscreenCanvasRenderingContext2D, request: MemeRequest, width: number, height: number) {
  const shortSide = Math.min(width, height);
  const padding = Math.max(2, Math.ceil(shortSide * .035));
  // Leave room for a strip on large photos without making the output unbounded.
  const room = request.above ? Math.min(height, Math.floor(36_000_000 / width) - height) : height;
  const minSize = Math.max(12, Math.ceil(shortSide * .02));
  const maxSize = Math.max(minSize, Math.round(shortSide * request.size / 100));
  draw.textAlign = "center";
  for (let size = maxSize; ; size = Math.max(minSize, Math.min(size - 1, Math.floor(size * .9)))) {
    draw.font = memeFont(size);
    const outline = request.above ? 0 : Math.max(1, size * .09);
    const available = width - 2 * padding - outline;
    const measure = (words: string) => {
      const ink = draw.measureText(words);
      return Math.max(ink.width, 2 * ink.actualBoundingBoxLeft, 2 * ink.actualBoundingBoxRight);
    };
    function block(text: string) {
      const lines = wrapText(text, available, measure);
      let ascent = .85 * size;
      let descent = .15 * size;
      for (const line of lines) {
        const ink = draw.measureText(line);
        ascent = Math.max(ascent, ink.actualBoundingBoxAscent);
        descent = Math.max(descent, ink.actualBoundingBoxDescent);
      }
      const step = Math.ceil(ascent + descent + Math.max(outline, size * .12));
      return { lines, ascent, step, height: step * lines.length };
    }
    const top = block(request.top);
    const bottom = block(request.bottom);
    const gap = top.height && bottom.height ? padding : 0;
    const needed = Math.ceil(2 * padding + outline + top.height + bottom.height + gap);
    if (needed <= room && [...top.lines, ...bottom.lines].every((line) => measure(line) <= available)) {
      return { size, outline, padding, top, bottom, gap, strip: request.above ? needed : 0 };
    }
    if (size === minSize) throw new Error("There are too many words for this picture.");
  }
}

async function makeMeme(request: MemeRequest, { signal }: TaskContext, previewOnly = false) {
  const { bitmap, type } = await decodeImage(request.file, signal);
  const output = type === "jpeg" ? "image/jpeg" : "image/png";
  const canvas = new OffscreenCanvas(1, 1);
  try {
    const scale = previewOnly ? Math.min(1, 600 / Math.max(bitmap.width, bitmap.height)) : 1;
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const layout = memeLayout(pictureContext(canvas, output), request, width, height);
    const { size, outline, padding, top, bottom, gap, strip } = layout;
    canvas.width = width;
    canvas.height = height + strip;
    const draw = pictureContext(canvas, output);
    if (strip) {
      draw.fillStyle = "#fff";
      draw.fillRect(0, 0, width, strip);
    }
    draw.drawImage(bitmap, 0, strip, width, height);
    draw.font = memeFont(size);
    draw.textAlign = "center";
    draw.fillStyle = strip ? "#000" : request.colour;
    draw.strokeStyle = request.colour === "#000000" ? "#fff" : "#000";
    draw.lineWidth = outline || 1;
    draw.lineJoin = "round";
    function write(block: typeof top, y: number) {
      for (const line of block.lines) {
        const baseline = y + block.ascent;
        if (outline) draw.strokeText(line, width / 2, baseline);
        draw.fillText(line, width / 2, baseline);
        y += block.step;
      }
    }
    const inset = padding + outline / 2;
    write(top, inset);
    write(bottom, strip ? inset + top.height + gap : height - inset - bottom.height);
    return previewOnly ? (await imagePreview(canvas, output)).blob : await savePicture(canvas, output, signal);
  } finally {
    bitmap.close();
    canvas.width = canvas.height = 1;
  }
}

async function fitSocial({ file, size, space, colour, position }: SocialRequest, { signal }: TaskContext) {
  const frame = socialSizes.find(({ id }) => id === size);
  if (!frame) throw new Error("Choose a size for your photo.");
  const { width, height } = frame;
  const bitmap = await openImage(file, signal);
  const canvas = new OffscreenCanvas(width, height);
  try {
    const draw = pictureContext(canvas, "image/jpeg");
    const crop = cropRect(bitmap.width, bitmap.height, frame, position);
    if (space === "crop") {
      draw.drawImage(bitmap, crop.x, crop.y, crop.width, crop.height, 0, 0, width, height);
    } else {
      if (space === "blur") {
        const scale = 480 / Math.max(width, height);
        const backdrop = new OffscreenCanvas(Math.round(width * scale), Math.round(height * scale));
        try {
          const bg = pictureContext(backdrop, "image/jpeg");
          bg.drawImage(bitmap, crop.x, crop.y, crop.width, crop.height, 0, 0, backdrop.width, backdrop.height);
          const pixels = bg.getImageData(0, 0, backdrop.width, backdrop.height);
          blurPixels(pixels.data, backdrop.width, backdrop.height, 12);
          bg.putImageData(pixels, 0, 0);
          draw.drawImage(backdrop, 0, 0, width, height);
        } finally {
          backdrop.width = backdrop.height = 1;
        }
      } else {
        draw.fillStyle = space === "own" ? colour : space;
        draw.fillRect(0, 0, width, height);
      }
      const box = containBox(bitmap, frame);
      draw.drawImage(bitmap, box.x, box.y, box.width, box.height);
    }
    return await savePicture(canvas, "image/jpeg", signal);
  } finally {
    bitmap.close();
    canvas.width = canvas.height = 1;
  }
}

async function findPerson(file: File, { signal, progress, transfer }: TaskContext) {
  const bitmap = await openImage(file, signal);
  try {
    const { findPhotoPerson } = await import("./photo-cutout");
    signal.throwIfAborted();
    const found = await findPhotoPerson(bitmap, signal, progress);
    if ("unavailable" in found) throw new Error(found.unavailable);
    transfer(found.person.mask.buffer as ArrayBuffer);
    return found.person;
  } finally {
    bitmap.close();
  }
}

async function blurBackground({ file, person, softness }: BlurRequest, { signal }: TaskContext) {
  const bitmap = await openImage(file, signal);
  const { width, height, mask } = person;
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const backdrop = new OffscreenCanvas(width, height);
  try {
    const draw = pictureContext(canvas, "image/jpeg");
    const bg = pictureContext(backdrop, "image/png");
    bg.drawImage(bitmap, 0, 0, width, height);
    const image = bg.getImageData(0, 0, width, height);
    const pixels = new Float32Array(image.data);
    for (let p = 0; p < mask.length; p++) {
      // Give uncertain edge pixels little weight and exclude the person from the blur.
      pixels[p * 4 + 3] *= Math.max(0, 1 - mask[p] / 64);
    }
    blurPixels(pixels, width, height, Math.max(1, Math.round(Math.max(width, height) * softness / 1800)));
    for (let p = 0; p < mask.length; p++) {
      const i = p * 4;
      for (let c = 0; c < 3; c++) image.data[i + c] = pixels[i + c];
      // Blend back over the original only where the blur has background samples.
      const weight = Math.min(1, pixels[i + 3] / 12);
      image.data[i + 3] = weight * (255 - mask[p]);
    }
    bg.putImageData(image, 0, 0);
    draw.drawImage(bitmap, 0, 0);
    draw.drawImage(backdrop, 0, 0, bitmap.width, bitmap.height);
    return await savePicture(canvas, "image/jpeg", signal);
  } finally {
    bitmap.close();
    canvas.width = canvas.height = backdrop.width = backdrop.height = 1;
  }
}

serveTasks<{
  meme: MemeRequest; memePreview: MemeRequest; social: SocialRequest; blur: BlurRequest;
  preview: File; findPerson: File;
}>(self as unknown as DedicatedWorkerGlobalScope, {
  meme: serial(makeMeme),
  memePreview: serial((request, context) => makeMeme(request, context, true)),
  social: serial(fitSocial),
  blur: serial(blurBackground),
  preview: serial(previewPhoto),
  findPerson: serial(findPerson),
});
