import { paperBrightness, pixelLight } from "./ink";
import { usableCorners, type Corners, type Point } from "./warp";

interface Pixels {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

export type ScanLook = "colour" | "clean" | "bw";

const cross = (a: Point, b: Point, c: Point) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
const area = (points: Point[]) => points.reduce((sum, p, i) => sum + cross(points[0], p, points[(i + 1) % points.length]), 0) / 2;

function hull(points: Point[]) {
  const half = (sorted: Point[]) => {
    const out: Point[] = [];
    for (const point of sorted) {
      while (out.length >= 2 && cross(out[out.length - 2], out[out.length - 1], point) <= 0) out.pop();
      out.push(point);
    }
    return out.slice(0, -1);
  };
  points.sort((a, b) => a.x - b.x || a.y - b.y);
  return [...half(points), ...half(points.reverse())];
}

function quadrilateral(points: Point[]): Corners | null {
  const outline = hull(points);
  const outlineArea = area(outline);
  while (outline.length > 4) {
    let smallest = Infinity, remove = 0;
    for (const [i, p] of outline.entries()) {
      const loss = cross(outline[(i + outline.length - 1) % outline.length], p, outline[(i + 1) % outline.length]);
      if (loss < smallest) { smallest = loss; remove = i; }
    }
    outline.splice(remove, 1);
  }
  if (outline.length !== 4 || area(outline) < outlineArea * .92) return null;
  const first = outline.reduce((best, p, i) => p.x + p.y < outline[best].x + outline[best].y ? i : best, 0);
  return [outline[first], outline[(first + 1) % 4], outline[(first + 2) % 4], outline[(first + 3) % 4]];
}

function edgeSupport(corners: Corners, light: Uint8Array, width: number, height: number) {
  const offset = Math.max(2, Math.min(width, height) * .015);
  const at = (x: number, y: number) => light[Math.floor(y) * width + Math.floor(x)];
  let supported = 0;
  for (const [index, a] of corners.entries()) {
    const b = corners[(index + 1) % 4];
    const dx = b.x - a.x, dy = b.y - a.y, length = Math.hypot(dx, dy);
    const nx = -dy * offset / length, ny = dx * offset / length;
    let count = 0;
    for (let i = 1; i < 16; i++) {
      const x = a.x + dx * i / 16, y = a.y + dy * i / 16;
      const outerX = x - nx, outerY = y - ny;
      if (outerX < 0 || outerY < 0 || outerX >= width || outerY >= height) continue;
      if (at(x + nx, y + ny) >= at(outerX, outerY) + 22) count++;
    }
    if (count < 9) return 0;
    supported += count;
  }
  return supported;
}

/** Find the outline of a light sheet on a darker surface, in photo coordinates. */
export function findPage(pixels: Pixels): Corners | null {
  const { width, height, data } = pixels;
  if (!Number.isInteger(width) || !Number.isInteger(height) || Math.min(width, height) < 16 ||
    data.length !== width * height * 4) return null;
  const light = pixelLight(pixels);
  const histogram = new Uint32Array(256);
  for (const value of light) histogram[value]++;
  const quantile = (fraction: number) => {
    let value = 0, count = histogram[0];
    while (count < light.length * fraction) count += histogram[++value];
    return value;
  };
  const dark = quantile(.10), bright = quantile(.90);
  if (bright < 135 || bright - dark < 35) return null;

  const queue = new Int32Array(light.length), seen = new Uint8Array(light.length);
  const left = new Int32Array(height), right = new Int32Array(height);
  let best: Corners | null = null, score = 0;
  for (const fraction of [.36, .50, .65]) {
    const threshold = Math.max(105, dark + (bright - dark) * fraction);
    seen.fill(0);
    for (let start = 0; start < light.length; start++) {
      if (seen[start] || light[start] < threshold) continue;
      let end = 1, touchesBorder = false, top = height, bottom = 0;
      queue[0] = start;
      seen[start] = 1;
      const visit = (next: number) => {
        if (seen[next] || light[next] < threshold) return;
        seen[next] = 1;
        queue[end++] = next;
      };
      for (let read = 0; read < end; read++) {
        const index = queue[read];
        const x = index % width, y = (index - x) / width;
        if (x > 0) visit(index - 1); else touchesBorder = true;
        if (x + 1 < width) visit(index + 1); else touchesBorder = true;
        if (y > 0) visit(index - width); else touchesBorder = true;
        if (y + 1 < height) visit(index + width); else touchesBorder = true;
      }
      if (touchesBorder || end < light.length * .12) continue;
      left.fill(width);
      right.fill(-1);
      for (let read = 0; read < end; read++) {
        const index = queue[read];
        const x = index % width, y = (index - x) / width;
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
        left[y] = Math.min(left[y], x);
        right[y] = Math.max(right[y], x);
      }
      const points: Point[] = [];
      for (let y = top; y <= bottom; y++) {
        points.push({ x: left[y] + .5, y: y + .5 });
        if (right[y] > left[y]) points.push({ x: right[y] + .5, y: y + .5 });
      }
      const corners = quadrilateral(points);
      if (!corners || !usableCorners(corners, width, height)) continue;
      const coverage = area([...corners]);
      if (coverage < light.length * .18 || end < coverage * .53) continue;
      const support = edgeSupport(corners, light, width, height);
      const candidate = support * coverage;
      if (candidate > score) {
        best = corners;
        score = candidate;
      }
    }
  }
  return best;
}

export function cleanPage(pixels: Pixels, look: ScanLook) {
  const { data, width, height } = pixels;
  const output = data.slice();
  if (look === "colour" || width < 1 || height < 1) return output;
  const light = pixelLight(pixels);
  const paperAt = paperBrightness(light, width, height);
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i++) {
      const p = i * 4;
      const paper = Math.max(64, paperAt(x, y));
      const relative = light[i] / paper;
      if (look === "bw") {
        const edge = Math.min(1, Math.max(0, (relative - .45) / .43));
        output[p] = output[p + 1] = output[p + 2] = 255 * edge * edge * (3 - 2 * edge);
      } else {
        const red = data[p], green = data[p + 1], blue = data[p + 2];
        const chroma = Math.max(red, green, blue) - Math.min(red, green, blue);
        const whiten = Math.min(1, Math.max(0, (relative - .83) / .12)) *
          Math.min(1, Math.max(0, (42 - chroma) / 23));
        const tone = Math.min(255, 255 * (relative / .94) ** 1.55);
        const shift = tone - light[i];
        for (let channel = p; channel < p + 3; channel++) {
          output[channel] = (data[channel] + shift) * (1 - whiten) + 255 * whiten;
        }
      }
    }
  }
  return output;
}
