export interface Dimensions { width: number; height: number }

export interface ResizeRequest extends Dimensions { file: File }

export interface ResizeSource extends Dimensions { extension: "jpg" | "png" | "webp" }

export const maxSide = 16_384;
export const sizeMessage = "Enter a size between 1 and 16,384 whole pixels.";

export function validPixels({ width, height }: Dimensions) {
  return [width, height].every((value) => Number.isInteger(value) && value >= 1 && value <= maxSide);
}
