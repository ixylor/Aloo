import { captionHeight, type CaptionLines } from "./photo-caption";
import type { CropRect } from "../tools/shared/crop-frame";

export type JointKind = "side" | "signature";

export const minJointSide = 40;
export const maxJointSide = 4096;
export const maxJointPixels = 4_000_000;

interface JointSize {
  width: number;
  height: number;
  lines: CaptionLines;
}

export function jointPhotoArea({ width, height, lines }: JointSize) {
  if (![width, height].every((side) => Number.isInteger(side) && side >= minJointSide && side <= maxJointSide) ||
      width * height > maxJointPixels) {
    throw new Error("Enter whole pixel sizes from 40 to 4096 per side and up to 4 megapixels total.");
  }
  const strip = captionHeight(height, lines);
  const first: CropRect = { x: 0, y: 0, width, height: height - strip };
  const caption = strip ? { x: 0, y: first.height, width, height: strip } : undefined;
  return { first, caption };
}

export function jointLayout(kind: JointKind, { gap, ...size }: JointSize & { gap: number }) {
  const { first, caption } = jointPhotoArea(size);
  const axis = kind === "side" ? "width" : "height";
  const start = kind === "side" ? "x" : "y";
  const remaining = first[axis] - gap;
  if (!Number.isInteger(gap) || gap < 0 || remaining < 2) {
    throw new Error("Enter a whole pixel gap that leaves room for both pictures.");
  }
  const second: CropRect = { ...first };
  first[axis] = kind === "side" ? Math.floor(remaining / 2) : remaining - Math.max(1, Math.floor(remaining / 4));
  second[axis] = remaining - first[axis];
  second[start] = first[axis] + gap;
  return { first, second, caption };
}
