export interface Point { x: number; y: number }
export type Corners = readonly [Point, Point, Point, Point];

export function wholePhoto(width: number, height: number): Corners {
  return [{ x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: height }, { x: 0, y: height }];
}

export function isWholePhoto(corners: Corners, width: number, height: number) {
  return wholePhoto(width, height).every(({ x, y }, index) => corners[index].x === x && corners[index].y === y);
}

function edge(a: Point, b: Point, x: number, y: number) {
  return (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x);
}

export function usableCorners(corners: Corners, width: number, height: number) {
  if (![width, height].every((side) => Number.isFinite(side) && side > 0)) return false;
  if (corners.length !== 4 || !corners.every(({ x, y }) =>
    Number.isFinite(x) && Number.isFinite(y) && x >= 0 && x <= width && y >= 0 && y <= height)) return false;
  const [a, b, c, d] = corners;
  // The points follow the image clockwise, and the crop covers at least one percent.
  return corners.every((point, index) => {
    const next = corners[(index + 1) % 4], after = corners[(index + 2) % 4];
    return edge(point, next, after.x, after.y) > 0;
  }) && edge(a, b, c.x, c.y) + edge(a, c, d.x, d.y) >= width * height * 0.02;
}

/** Map output edge coordinates onto the quadrilateral in the source photo. */
export function projection([a, b, c, d]: Corners, width: number, height: number) {
  const bx = b.x - c.x, by = b.y - c.y;
  const dx = d.x - c.x, dy = d.y - c.y;
  const sx = a.x - b.x + c.x - d.x, sy = a.y - b.y + c.y - d.y;
  const determinant = bx * dy - dx * by;
  const g = (sx * dy - dx * sy) / determinant;
  const h = (bx * sy - sx * by) / determinant;
  const ux = (b.x * (1 + g) - a.x) / width, uy = (b.y * (1 + g) - a.y) / width;
  const vx = (d.x * (1 + h) - a.x) / height, vy = (d.y * (1 + h) - a.y) / height;
  return (x: number, y: number): Point => {
    const w = 1 + g * x / width + h * y / height;
    return { x: (a.x + ux * x + vx * y) / w, y: (a.y + uy * x + vy * y) / w };
  };
}

export function warp({ data, width, height }: { data: Uint8ClampedArray; width: number; height: number },
  corners: Corners, outWidth: number, outHeight: number) {
  if (![width, height, outWidth, outHeight].every((n) => Number.isSafeInteger(n) && n > 0) ||
    data.length !== width * height * 4 || !usableCorners(corners, width, height)) {
    throw new RangeError("Choose four corners that form a card inside the photo.");
  }
  if (outWidth === width && outHeight === height && isWholePhoto(corners, width, height)) return data.slice();
  const pixels = new Uint8ClampedArray(outWidth * outHeight * 4);
  const at = projection(corners, outWidth, outHeight);
  const [a, b, c, d] = corners;
  const inside = (x: number, y: number) =>
    edge(a, b, x, y) >= 0 && edge(b, c, x, y) >= 0 && edge(c, d, x, y) >= 0 && edge(d, a, x, y) >= 0;
  const sums = new Float64Array(4);
  function sample({ x, y }: Point) {
    const left = Math.floor(x - 0.5), top = Math.floor(y - 0.5);
    const fx = x - 0.5 - left, fy = y - 0.5 - top;
    let weight = 0, red = 0, green = 0, blue = 0, alpha = 0;
    for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
      const px = left + dx, py = top + dy;
      // Extend the card at its edges by weighting only centres inside the marks.
      if (px < 0 || px >= width || py < 0 || py >= height || !inside(px + 0.5, py + 0.5)) continue;
      const w = (dx ? fx : 1 - fx) * (dy ? fy : 1 - fy);
      const index = (py * width + px) * 4;
      const opacity = data[index + 3] * w;
      weight += w;
      red += data[index] * opacity;
      green += data[index + 1] * opacity;
      blue += data[index + 2] * opacity;
      alpha += opacity;
    }
    if (weight) {
      sums[0] += red / weight;
      sums[1] += green / weight;
      sums[2] += blue / weight;
      sums[3] += alpha / weight;
    }
    return weight > 0;
  }
  const centre = at(outWidth / 2, outHeight / 2);
  function sampleCount(a: Point, b: Point) {
    const span = 2 * Math.hypot(a.x - b.x, a.y - b.y);
    return span < 1.5 ? 1 : Math.min(16, Math.ceil(span));
  }
  for (let y = 0; y < outHeight; y++) for (let x = 0; x < outWidth; x++) {
    const middle = at(x + 0.5, y + 0.5);
    const right = at(x + 1, y + 0.5), bottom = at(x + 0.5, y + 1);
    const nx = sampleCount(middle, right), ny = sampleCount(middle, bottom);
    sums.fill(0);
    let count = 0;
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const point = nx === 1 && ny === 1 ? middle : at(x + (i + 0.5) / nx, y + (j + 0.5) / ny);
      if (sample(point)) count++;
    }
    // At a very sharp corner all four neighbouring centres may be outside.
    for (let t = 1 / Math.max(width, height); !count && t < 2; t *= 2) {
      const amount = Math.min(t, 1);
      if (sample({ x: middle.x + (centre.x - middle.x) * amount, y: middle.y + (centre.y - middle.y) * amount })) count++;
    }
    const index = (y * outWidth + x) * 4;
    if (sums[3]) {
      for (let channel = 0; channel < 3; channel++) pixels[index + channel] = sums[channel] / sums[3];
      pixels[index + 3] = sums[3] / count;
    }
  }
  return pixels;
}
