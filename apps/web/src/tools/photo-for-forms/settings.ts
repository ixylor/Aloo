import { formByteRange } from "../../lib/form-presets";

export const maxSide = 4096;
export const maxOutputPixels = 4_000_000;
export const maxKB = 25 * 1024;

export interface PhotoSettings {
  width: number;
  height: number;
  minKB: number;
  maxKB: number;
}

export interface Position {
  x: number;
  y: number;
}

export interface PhotoRequest {
  settings: PhotoSettings;
  position: Position;
  white: boolean;
}

export interface PhotoPreview {
  blob: Blob;
  width: number;
  height: number;
}

export interface PhotoResult {
  blob: Blob;
  hitTarget: boolean;
  padded: boolean;
}

export function photoLimits({ width, height, minKB, maxKB: upperKB }: PhotoSettings) {
  if (![width, height].every((side) => Number.isInteger(side) && side >= 1 && side <= maxSide) ||
      width * height > maxOutputPixels) {
    throw new Error("Enter whole pixel sizes up to 4096 px per side and 4 megapixels total.");
  }
  const { minBytes, maxBytes: targetBytes } = formByteRange(minKB, upperKB);
  if (!Number.isFinite(minBytes) || !Number.isFinite(targetBytes) || minKB < 0 ||
      targetBytes < 1 || upperKB > maxKB || minBytes > targetBytes) {
    throw new Error("Enter a valid size range up to 25 MB. The maximum must be at least the minimum.");
  }
  return { minBytes, targetBytes };
}

export function cropRect(width: number, height: number, settings: PhotoSettings, position: Position) {
  const ratio = settings.width / settings.height;
  const cropWidth = Math.min(width, height * ratio);
  const cropHeight = Math.min(height, width / ratio);
  return {
    x: (width - cropWidth) * position.x,
    y: (height - cropHeight) * position.y,
    width: cropWidth,
    height: cropHeight,
  };
}

