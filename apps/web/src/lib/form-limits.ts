import { formByteRange } from "./form-presets";

export const maxMinimumKB = 25_000;
export const maxSide = 4096;
export const maxOutputPixels = 4_000_000;

export interface PhotoSettings {
  width: number;
  height: number;
  minKB: number;
  maxKB: number;
}

export function checkFormDimensions({ width, height }: Pick<PhotoSettings, "width" | "height">) {
  if (![width, height].every((side) => Number.isInteger(side) && side >= 1 && side <= maxSide) ||
      width * height > maxOutputPixels) {
    throw new Error("Enter whole pixel sizes up to 4096 px per side and 4 megapixels total.");
  }
}

export function formSizeLimits({ minKB, maxKB }: { minKB: number; maxKB: number }) {
  const { minBytes, maxBytes: targetBytes } = formByteRange(minKB, maxKB);
  if (!Number.isSafeInteger(minBytes) || minKB < 0 || minKB > maxMinimumKB) {
    throw new Error("Enter a smallest size from zero to 25,000 KB.");
  }
  if (!Number.isSafeInteger(targetBytes) || targetBytes < 1) {
    throw new Error("Enter a valid largest size greater than zero.");
  }
  if (minBytes > targetBytes) throw new Error("The smallest size must be less than the largest size.");
  return { minBytes, targetBytes };
}
