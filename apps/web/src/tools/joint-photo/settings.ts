import { jointLayout, jointPhotoArea, type JointKind } from "../../lib/joint-photo";
import { captionLines, type CaptionLines, type PhotoCaption } from "../../lib/photo-caption";
import type { CropRect, Position } from "../shared/crop-frame";

export type Mode = JointKind | "caption";

export { formSizeLimits as jointLimits, maxMinimumKB } from "../../lib/form-limits";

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

