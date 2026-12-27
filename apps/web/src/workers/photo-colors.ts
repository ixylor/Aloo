import { serveTasks } from "../../../../packages/worker-runtime/src/index";
import { makePalette } from "../lib/palette";
import { fitDimensions } from "../lib/target-size";
import { imagePreview, openImage } from "./image";

type Spot = { x: number; y: number };
type Tasks = { open: File; palette: number; look: Spot };
const radius = 5;
const side = radius * 2 + 1;
let photo: { bitmap: ImageBitmap; sample?: Uint8ClampedArray } | undefined;
let opening = 0;

function contextFor(width: number, height: number) {
  const context = new OffscreenCanvas(width, height).getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("This browser cannot read colours from the photo.");
  return context;
}

serveTasks<Tasks>(self, {
  async open(file, { signal }) {
    const version = ++opening;
    photo?.bitmap.close();
    photo = undefined;
    const bitmap = await openImage(file, signal);
    try {
      const preview = await imagePreview(bitmap, "image/png");
      signal.throwIfAborted();
      if (version !== opening) throw new DOMException("The photo was replaced.", "AbortError");
      photo = { bitmap };
      return preview;
    } finally {
      if (photo?.bitmap !== bitmap) bitmap.close();
    }
  },
  palette(count) {
    if (!photo) throw new Error("Choose a photo first.");
    if (!Number.isInteger(count) || count < 5 || count > 8) throw new Error("Choose 5 to 8 colours.");
    if (!photo.sample) {
      const { bitmap } = photo;
      const { width, height } = fitDimensions(bitmap.width, bitmap.height, { maxWidth: 200, maxHeight: 200 });
      const context = contextFor(width, height);
      context.imageSmoothingEnabled = false;
      context.drawImage(bitmap, 0, 0, width, height);
      photo.sample = context.getImageData(0, 0, width, height).data;
    }
    return makePalette(photo.sample, count);
  },
  look({ x, y }, { transfer }) {
    if (!photo) throw new Error("Choose a photo first.");
    const { bitmap } = photo;
    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= bitmap.width || y >= bitmap.height) {
      throw new Error("Choose a spot inside the photo.");
    }
    const left = Math.max(0, x - radius), top = Math.max(0, y - radius);
    const width = Math.min(bitmap.width, x + radius + 1) - left;
    const height = Math.min(bitmap.height, y + radius + 1) - top;
    const context = contextFor(side, side);
    context.drawImage(bitmap, left, top, width, height, left - x + radius, top - y + radius, width, height);
    const pixels = context.getImageData(0, 0, side, side);
    transfer(pixels.data.buffer);
    return pixels;
  },
});
