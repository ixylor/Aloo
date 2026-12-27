export const markSpots = [
  "top-left", "top", "top-right", "left", "middle", "right", "bottom-left", "bottom", "bottom-right",
] as const;

export type MarkSpot = typeof markSpots[number];
export type MarkOptions = { spot: MarkSpot; size: number; angle: number; repeat: boolean };

export function markPlaces(photo: { width: number; height: number }, shape: number,
  { spot, size, angle, repeat }: MarkOptions) {
  if (![photo.width, photo.height, shape, size].every((value) => Number.isFinite(value) && value > 0) ||
      !Number.isFinite(angle) || !markSpots.includes(spot)) {
    throw new Error("Invalid watermark dimensions or placement.");
  }

  let width = photo.width * (size / 100);
  let height = width / shape;
  if (!Number.isFinite(height) || !Number.isFinite(width) || width <= 0 || height <= 0) {
    throw new Error("Invalid watermark dimensions.");
  }
  const turn = (angle % 360) * Math.PI / 180;
  const cos = Math.cos(turn), sin = Math.sin(turn);
  const c = Math.abs(cos), s = Math.abs(sin);
  const middleX = photo.width / 2, middleY = photo.height / 2;

  if (!repeat) {
    const boxWidth = width * c + height * s, boxHeight = width * s + height * c;
    const scale = Math.min(1, photo.width / boxWidth, photo.height / boxHeight);
    width *= scale;
    height *= scale;
    const halfWidth = boxWidth * scale / 2, halfHeight = boxHeight * scale / 2;
    const margin = Math.min(photo.width, photo.height) * .025;
    const insetX = Math.min(halfWidth + margin, middleX), insetY = Math.min(halfHeight + margin, middleY);
    const x = spot.includes("left") ? insetX : spot.includes("right") ? photo.width - insetX : middleX;
    const y = spot.includes("top") ? insetY : spot.includes("bottom") ? photo.height - insetY : middleY;
    return [{ x, y, width, height, angle }];
  }

  // Lay out staggered rows in the mark's own coordinates, so turning the grid preserves the gaps.
  const across = middleX * c + middleY * s;
  const down = middleX * s + middleY * c;
  let stepX = Math.max(width * 1.25, across / 249);
  let stepY = Math.max(height + width * .2, down / 249);
  const rows = () => Math.floor(down / stepY + .5);
  const count = () => (2 * rows() + 1) * (Math.ceil(2 * (across / stepX)) + 1);
  while (count() > 500) {
    const spread = Math.max(1.1, Math.sqrt(count() / 500));
    stepX *= spread;
    stepY *= spread;
  }

  const places = [];
  for (let row = -rows(); row <= rows(); row++) {
    const offset = row % 2 === 0 ? 0 : .5;
    // Include the nearest tile to either edge, even when its centre falls outside the photo.
    const first = Math.floor(-across / stepX - offset + .5);
    const last = Math.floor(across / stepX - offset + .5);
    for (let col = first; col <= last; col++) {
      const x = (col + offset) * stepX, y = row * stepY;
      places.push({ x: middleX + x * cos - y * sin, y: middleY + x * sin + y * cos, width, height, angle });
    }
  }
  return places;
}
