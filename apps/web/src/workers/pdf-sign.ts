/// <reference lib="webworker" />
import { maxStampPictures, type StampPicture } from "../../../../engines/pdfedit/js/pdfedit";
import { cleanInk } from "../lib/ink";
import { maxSignBytes, maxSignMarks, signStamp, type SignMark } from "../lib/pdf-sign";
import { isPlainText } from "../lib/pdf-stamp";
import { drawStrokes, inkBounds, padHeight, padWidth, type Stroke } from "../tools/signature-maker/strokes";
import { pictureFromFile, textPicture } from "./pdf-marks";

export type SignPictureRequest = { file: File } | { strokes: Stroke[] };
export type SignRequest = { file: File; marks: SignMark[]; pictures: Blob[] };

function drawing(width: number, height: number) {
  const context = new OffscreenCanvas(width, height).getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("This browser could not draw the signature.");
  return context;
}

export async function signPicture(request: SignPictureRequest) {
  let cropped: OffscreenCanvasRenderingContext2D;
  if ("strokes" in request) {
    if (!request.strokes.length) throw new Error("Draw your signature first.");
    const bounds = inkBounds(request.strokes);
    const left = Math.max(0, Math.floor(bounds.left) - 2);
    const top = Math.max(0, Math.floor(bounds.top) - 2);
    const right = Math.min(padWidth, Math.ceil(bounds.left + bounds.width) + 2);
    const bottom = Math.min(padHeight, Math.ceil(bounds.top + bounds.height) + 2);
    cropped = drawing(right - left, bottom - top);
    cropped.translate(-left, -top);
    drawStrokes(cropped, request.strokes);
  } else {
    if (request.file.size > maxSignBytes) throw new Error("Choose a signature picture up to 100 MB.");
    const bitmap = await createImageBitmap(request.file).catch(() => {
      throw new Error("This picture could not be read. Use a JPG, PNG or WebP picture.");
    });
    try {
      const scale = Math.min(1, padWidth / Math.max(bitmap.width, bitmap.height));
      const width = Math.max(1, Math.round(bitmap.width * scale));
      const height = Math.max(1, Math.round(bitmap.height * scale));
      const source = drawing(width, height);
      source.drawImage(bitmap, 0, 0, width, height);
      const pixels = source.getImageData(0, 0, width, height);
      const { data, box } = cleanInk(pixels, { kind: "signature", strength: 50, color: "keep" });
      if (!box) throw new Error("No signature was found. Try a clearer picture with darker ink.");
      pixels.data.set(data);
      cropped = drawing(box.width + 4, box.height + 4);
      cropped.putImageData(pixels, 2 - box.x, 2 - box.y, box.x, box.y, box.width, box.height);
    } finally {
      bitmap.close();
    }
  }
  return cropped.canvas.convertToBlob({ type: "image/png" });
}

export async function signPdf(data: Uint8Array, sizes: { width: number; height: number }[],
  request: SignRequest, stamp: (data: Uint8Array, layer: ReturnType<typeof signStamp>) => { bytes: Uint8Array; pages: number },
  signal: AbortSignal, progress: (value: number) => void) {
  if (!request.marks.length || request.marks.length > maxSignMarks) throw new Error(`Add between 1 and ${maxSignMarks} marks.`);
  let pending: SignMark[] = [];
  let pictures: StampPicture[] = [];
  const indices = new Map<number | string, { picture: number; width?: number }>();
  let output = { bytes: data, pages: sizes.length };
  function apply() {
    signal.throwIfAborted();
    output = stamp(output.bytes, signStamp(sizes, pending, pictures));
    pending = [];
    pictures = [];
    indices.clear();
  }
  for (const [index, mark] of request.marks.entries()) {
    signal.throwIfAborted();
    const key = mark.kind === "picture" ? mark.picture
      : (mark.kind === "text" || mark.kind === "date") && !isPlainText(mark.text)
        ? JSON.stringify([mark.text, mark.size, mark.colour]) : undefined;
    if (key === undefined) {
      pending.push(mark);
    } else {
      if (!indices.has(key)) {
        if (pictures.length === maxStampPictures) apply();
        let image: StampPicture;
        let width: number | undefined;
        if (mark.kind === "picture") {
          const blob = request.pictures[mark.picture];
          if (!blob) throw new Error("Choose a picture for this mark.");
          image = await pictureFromFile(blob);
        } else if (mark.kind === "text" || mark.kind === "date") {
          const drawn = await textPicture(mark.text, mark.size, mark.colour);
          image = drawn.picture;
          width = drawn.width;
        } else {
          throw new Error("Choose a picture for this mark.");
        }
        indices.set(key, { picture: pictures.length, width });
        pictures.push(image);
      }
      const { picture, width: naturalWidth } = indices.get(key)!;
      const page = sizes[mark.page];
      const width = naturalWidth === undefined ? mark.width : Math.min(mark.width, naturalWidth / page.width);
      pending.push({ ...mark, kind: "picture", picture, width, x: mark.x + (mark.width - width) / 2 });
    }
    progress((index + 1) / (request.marks.length + 1));
  }
  if (pending.length) apply();
  progress(1);
  return output;
}
