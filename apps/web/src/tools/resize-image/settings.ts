export interface Dimensions { width: number; height: number }

export interface ResizeRequest extends Dimensions {
  file: File;
  /** Also make the file at most this size, keeping the width and height. */
  targetBytes?: number;
}

export interface ResizeSource extends Dimensions { extension: "jpg" | "png" | "webp" }

export const maxSide = 16_384;
export const maxPixels = 32_000_000;
export const sizeMessage = "Enter a size between 1 and 16,384 whole pixels.";
export const tooManyPixelsMessage = "That's too big: the limit is 32 megapixels (for example 6500 × 4900).";

export function validPixels({ width, height }: Dimensions) {
  return [width, height].every((value) => Number.isInteger(value) && value >= 1 && value <= maxSide)
    && width * height <= maxPixels;
}

export type ResizeMode = "px" | "percent" | "cm";

/** A plain message for what is wrong with the requested size, in the units the person typed. */
export function sizeProblem(dimensions: Dimensions, mode: ResizeMode | string, dpi?: number): string | null {
  if (mode === "cm" && !(Number(dpi) > 0)) return "Enter a DPI above 0.";
  const { width, height } = dimensions;
  const finite = Number.isFinite(width) && Number.isFinite(height) && width >= 1 && height >= 1;
  if (!finite) {
    if (mode === "cm") return "Enter a width and height in centimetres, for example 3.5 and 4.5.";
    if (mode === "percent") return "Enter a percent above 0.";
    return sizeMessage;
  }
  if (width > maxSide || height > maxSide) return "That's too big: each side can be at most 16,384 pixels.";
  if (width * height > maxPixels) return tooManyPixelsMessage;
  if (!Number.isInteger(width) || !Number.isInteger(height)) return sizeMessage;
  return null;
}
