import { formByteRange } from "../../lib/form-presets";
import { jointLayout, jointPhotoArea, type JointKind } from "../../lib/joint-photo";
import { captionLines, type CaptionLines, type PhotoCaption } from "../../lib/photo-caption";
import type { CropRect, Position } from "../shared/crop-frame";

export type Mode = JointKind | "caption";

export const maxMinimumKB = 25_000;

export const modes = {
  side: { width: 600, height: 400, filename: "joint-photo.jpg" },
  signature: { width: 413, height: 650, filename: "photo-with-signature.jpg" },
  caption: { width: 413, height: 531, filename: "photo-with-name.jpg" },
};

export interface JointPhoto {
  file: File;
  position: Position;
  zoom: number;
}

export interface JointSettings extends PhotoCaption {
  kind: Mode;
  width: number;
  height: number;
  minKB: number;
  maxKB: number;
}

export interface JointRequest extends JointSettings {
  first: JointPhoto;
  second?: JointPhoto;
}

export function jointBoxes({ kind, width, height, name, date }: JointSettings): {
  first: CropRect;
  second?: CropRect;
  caption?: CropRect;
} {
  const lines = captionLines({ name, date }).length as CaptionLines;
  const size = { width, height, lines };
  return kind === "caption" ? jointPhotoArea(size) : jointLayout(kind, { ...size, gap: 0 });
}

export function jointLimits({ minKB, maxKB }: JointSettings) {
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
