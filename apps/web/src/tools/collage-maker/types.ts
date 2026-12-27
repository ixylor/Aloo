import type { CollageCell } from "../../lib/collage";
import type { Position } from "../shared/crop-frame";

const longSide = 2400;
export const maxCollagePhotos = 9;
export const pictureShapes = ["1:1", "4:3", "3:4", "16:9", "9:16"] as const;

export function collageSize(shape: string) {
  const [wide, tall] = shape.split(":").map(Number);
  const scale = longSide / Math.max(wide, tall);
  return { width: Math.round(wide * scale), height: Math.round(tall * scale) };
}

export interface CollageRequest {
  width: number;
  height: number;
  colour: string;
  format: "jpg" | "png";
  photos: { file: File; box: CollageCell; position: Position; zoom: number }[];
}
