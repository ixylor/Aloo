import type { CropRect, Position } from "../tools/shared/crop-frame";

export type CoverStyle = "black" | "white" | "squares";
export const maxBoxes = 50;

const clamp = (value: number, max: number) => Math.max(0, Math.min(value, max));

export function boxFrom(start: Position, end: Position, width: number, height: number): CropRect {
  const x = clamp(Math.min(start.x, end.x), width);
  const y = clamp(Math.min(start.y, end.y), height);
  return {
    x, y,
    width: clamp(Math.max(start.x, end.x), width) - x,
    height: clamp(Math.max(start.y, end.y), height) - y,
  };
}

export function keepInside(box: CropRect, width: number, height: number): CropRect {
  const w = clamp(box.width, width);
  const h = clamp(box.height, height);
  return { x: clamp(box.x, width - w), y: clamp(box.y, height - h), width: w, height: h };
}

export function pixelBox(box: CropRect, width: number, height: number): CropRect {
  if (![box.x, box.y, box.width, box.height].every(Number.isFinite) || box.width <= 0 || box.height <= 0) {
    throw new Error("Choose an area inside the picture.");
  }
  const clipped = boxFrom(box, { x: box.x + box.width, y: box.y + box.height }, width, height);
  if (!clipped.width || !clipped.height) throw new Error("Choose an area inside the picture.");
  const x = Math.floor(clipped.x);
  const y = Math.floor(clipped.y);
  return { x, y, width: Math.ceil(clipped.x + clipped.width) - x, height: Math.ceil(clipped.y + clipped.height) - y };
}

export function coverPixels(data: Uint8ClampedArray, width: number, height: number, box: CropRect, style: CoverStyle) {
  const area = pixelBox(box, width, height);
  const right = area.x + area.width;
  const bottom = area.y + area.height;
  const side = style === "squares" ? Math.ceil(Math.max(area.width, area.height) / 8) : Math.max(area.width, area.height);
  for (let y = area.y; y < bottom; y += side) {
    for (let x = area.x; x < right; x += side) {
      const w = Math.min(side, right - x);
      const h = Math.min(side, bottom - y);
      let red = style === "white" ? 255 : 0;
      let green = red;
      let blue = red;
      if (style === "squares") {
        for (let row = y; row < y + h; row++) {
          for (let i = (row * width + x) * 4, end = i + w * 4; i < end; i += 4) {
            red += data[i];
            green += data[i + 1];
            blue += data[i + 2];
          }
        }
        red /= w * h;
        green /= w * h;
        blue /= w * h;
      }
      for (let row = y; row < y + h; row++) {
        for (let i = (row * width + x) * 4, end = i + w * 4; i < end; i += 4) {
          data[i] = red;
          data[i + 1] = green;
          data[i + 2] = blue;
          data[i + 3] = 255;
        }
      }
    }
  }
}
