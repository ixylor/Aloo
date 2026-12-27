import type { CropRect } from "../tools/shared/crop-frame";
import { maxRenderSide, pageSizeInPixels } from "./pdf-render-size";

export interface RedactBox extends CropRect { page: number }
export const maxRedactBytes = 100 * 1024 ** 2;
const maxPixels = 24_000_000;

export function redactPlan(total: number, input: RedactBox[], allPictures: boolean) {
  if (!Number.isSafeInteger(total) || total < 1) throw new Error("The PDF has no pages to cover.");
  if (!input.length) throw new Error("Add at least one box.");
  const boxes = new Map<number, RedactBox[]>();
  for (const box of input) {
    const { page, x, y, width, height } = box;
    if (!Number.isInteger(page) || page < 0 || page >= total) throw new Error("A box is on a page outside the PDF.");
    if (![x, y, width, height].every(Number.isFinite) ||
      x < 0 || y < 0 || width <= 0 || height <= 0 || x + width > 1 || y + height > 1) {
      throw new Error("Each box must be inside its page.");
    }
    const onPage = boxes.get(page) ?? [];
    onPage.push(box);
    boxes.set(page, onPage);
  }
  const pictures = allPictures ? Array.from({ length: total }, (_, page) => page) : [...boxes.keys()].sort((a, b) => a - b);
  return { pictures, boxes };
}

export function redactScale(size: { width: number; height: number }) {
  const { width, height } = pageSizeInPixels(size, { dpi: 200 });
  const scale = Math.min(1, maxRenderSide / width, maxRenderSide / height, Math.sqrt(maxPixels / width / height));
  return { width: Math.max(1, Math.floor(width * scale)), height: Math.max(1, Math.floor(height * scale)) };
}
