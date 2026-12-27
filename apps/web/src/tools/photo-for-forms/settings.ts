import { formByteRange } from "../../lib/form-presets";
import { checkFormDimensions, type PhotoSettings } from "../../lib/form-limits";
import type { Position } from "../shared/crop-frame";

export { maxSide, maxOutputPixels, type PhotoSettings } from "../../lib/form-limits";
export const maxKB = 25 * 1024;

export interface PhotoRequest {
  settings: PhotoSettings;
  position: Position;
  white: boolean;
  signature: boolean;
  dpi?: number;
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
  background?: "busy" | "error";
}

export function photoLimits({ width, height, minKB, maxKB: upperKB }: PhotoSettings) {
  checkFormDimensions({ width, height });
  const { minBytes, maxBytes: targetBytes } = formByteRange(minKB, upperKB);
  if (!Number.isFinite(minBytes) || !Number.isFinite(targetBytes) || minKB < 0 ||
      targetBytes < 1 || upperKB > maxKB || minBytes > targetBytes) {
    throw new Error("Enter a valid size range up to 25 MB. The maximum must be at least the minimum.");
  }
  return { minBytes, targetBytes };
}

