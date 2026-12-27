import type { CropRect } from "../tools/shared/crop-frame";

type Size = Pick<CropRect, "width" | "height">;
export type SplitOptions = { columns: number; rows: number; square?: boolean };
export type JoinOptions = { direction: "across" | "down"; gap: number };
export type PhotoShape = "circle" | "oval" | "rounded" | "heart" | "star";

export const maxJoinPictures = 20;
const maxJoinSide = 16_000;
const maxJoinPixels = 32_000_000;

export function splitGrid(width: number, height: number, { columns, rows, square }: SplitOptions): CropRect[] {
  if (![columns, rows].every((count) => Number.isInteger(count) && count >= 1 && count <= 10)) {
    throw new Error("Enter 1 to 10 for Across and Down.");
  }
  if (columns * rows < 2) throw new Error("Choose at least two parts.");
  if (columns > width || rows > height) throw new Error("This picture is too small for that many parts.");

  const side = Math.floor(Math.min(width / columns, height / rows));
  const left = square ? Math.floor((width - side * columns) / 2) : 0;
  const top = square ? Math.floor((height - side * rows) / 2) : 0;
  const xAt = (col: number) => square ? left + col * side : Math.round(col * width / columns);
  const yAt = (row: number) => square ? top + row * side : Math.round(row * height / rows);
  return Array.from({ length: columns * rows }, (_, index) => {
    const column = index % columns;
    const row = Math.floor(index / columns);
    const x = xAt(column);
    const y = yAt(row);
    return { x, y, width: xAt(column + 1) - x, height: yAt(row + 1) - y };
  });
}

export function joinPlan(sizes: Size[], { direction, gap }: JoinOptions) {
  if (sizes.length < 2 || sizes.length > maxJoinPictures) {
    throw new Error("Choose 2 to 20 pictures.");
  }
  if (!Number.isInteger(gap) || gap < 0 || gap > 200) throw new Error("Enter 0 to 200 for the gap.");
  if (!sizes.every(({ width, height }) => [width, height].every((side) => Number.isSafeInteger(side) && side > 0))) {
    throw new Error("A picture has an invalid size.");
  }
  const across = direction === "across";
  const length = across ? "width" : "height";
  const cross = across ? "height" : "width";
  const breadth = Math.max(...sizes.map((size) => size[cross]));
  const lengths = sizes.map((size) => size[length] * (breadth / size[cross]));
  const total = lengths.reduce((sum, value) => sum + value, gap * (sizes.length - 1));
  const scale = Math.min(1, maxJoinSide / Math.max(total, breadth), Math.sqrt(maxJoinPixels / total / breadth));
  const crossPixels = Math.max(1, Math.min(maxJoinSide, Math.floor(breadth * scale)));
  const longPixels = scale < 1
    ? Math.min(maxJoinSide, Math.floor(maxJoinPixels / crossPixels), Math.max(sizes.length, Math.floor(total * scale)))
    : Math.round(total);

  let offset = 0;
  let previousEnd = 0;
  const places = lengths.map((size, index): CropRect => {
    // Round shared edges together, leaving at least one pixel for every picture.
    const remaining = sizes.length - index - 1;
    const start = Math.max(previousEnd, Math.min(longPixels - remaining - 1, Math.round(offset * scale)));
    const end = remaining === 0 ? longPixels
      : Math.max(start + 1, Math.min(longPixels - remaining, Math.round((offset + size) * scale)));
    offset += size + gap;
    previousEnd = end;
    return across ? { x: start, y: 0, width: end - start, height: crossPixels }
      : { x: 0, y: start, width: crossPixels, height: end - start };
  });
  return {
    width: across ? longPixels : crossPixels,
    height: across ? crossPixels : longPixels,
    places,
    ...(scale < 1 ? { smaller: true } : {}),
  };
}

export function shapeBox(width: number, height: number, shape: PhotoShape): CropRect {
  if (shape === "oval" || shape === "rounded") return { x: 0, y: 0, width, height };
  const side = Math.min(width, height);
  return { x: Math.floor((width - side) / 2), y: Math.floor((height - side) / 2), width: side, height: side };
}
