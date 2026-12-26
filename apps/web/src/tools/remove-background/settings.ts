import { fitDimensions } from "../../lib/target-size";

/** Where the first guess of the background comes from: one plain colour, or MODNet finding people. */
export type MaskSourceId = "plain" | "people";
export type Fill = "transparent" | "white" | "colour" | "image";
export type BrushMode = "keep" | "erase";

export interface OpenResult {
  width: number;
  height: number;
  previewWidth: number;
  previewHeight: number;
  original: ImageData;
}

export interface FindRequest { source: MaskSourceId; tolerance: number; smooth: boolean }

export interface ViewResult {
  /** Background colours found (0 = no plain background). */
  found: number;
  /** Share of the photo that is kept, 0 to 1. */
  coverage: number;
  preview: ImageData;
  canUndo: boolean;
  canRedo: boolean;
  /** For "people": what ran the model (graphics chip or processor) and how long it took. */
  engine?: "gpu" | "cpu";
  seconds?: number;
}

/** Brush points in full-size pixels: x0, y0, x1, y1, … */
export interface PaintRequest { points: number[]; radius: number; mode: BrushMode; start: boolean }
export interface Patch { x: number; y: number; pixels: ImageData }

export interface SaveRequest { fill: Fill; colour: string }

export const tolerance = { min: 4, max: 60, initial: 20 };

/** Size of the on-screen copy: sharp enough for high-density screens, small to send. */
export function previewSize(width: number, height: number) {
  return fitDimensions(width, height, { maxWidth: 960, maxHeight: 720 });
}

/** Reads a colour written as #rrggbb. */
export function parseColour(value: string): [number, number, number] | null {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(value.trim());
  return match ? [parseInt(match[1], 16), parseInt(match[2], 16), parseInt(match[3], 16)] : null;
}

/** Where a picture of size (width, height) goes to cover a box of size (boxWidth, boxHeight),
 * centred and cropped evenly. */
export function coverRect(width: number, height: number, boxWidth: number, boxHeight: number) {
  const scale = Math.max(boxWidth / width, boxHeight / height);
  const w = width * scale, h = height * scale;
  return { x: (boxWidth - w) / 2, y: (boxHeight - h) / 2, width: w, height: h };
}

export function outputName(name: string, fill: Fill) {
  const dot = name.lastIndexOf(".");
  const stem = (dot > 0 ? name.slice(0, dot) : name) || "photo";
  return fill === "transparent" ? `${stem}-no-background.png` : `${stem}-new-background.jpg`;
}
