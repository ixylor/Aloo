export interface InkOptions {
  kind: "signature" | "thumb";
  strength: number;
  color: "keep" | "black" | "blue";
}

interface Pixels {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

export interface InkBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

function paperGrid(light: Uint8Array, width: number, height: number, columns: number, rows: number) {
  const grid = new Uint8Array(columns * rows);
  const histogram = new Uint32Array(256);
  for (let row = 0; row < rows; row++) {
    const top = Math.round(row * height / rows);
    const bottom = Math.round((row + 1) * height / rows);
    for (let col = 0; col < columns; col++) {
      const left = Math.round(col * width / columns);
      const right = Math.round((col + 1) * width / columns);
      histogram.fill(0);
      for (let y = top; y < bottom; y++) {
        for (let i = y * width + left; i < y * width + right; i++) histogram[light[i]]++;
      }
      // Use the brighter paper in each tile, without following individual bright pixels.
      const rank = Math.ceil((bottom - top) * (right - left) / 5);
      let value = 255;
      let count = histogram[value];
      while (count < rank) count += histogram[--value];
      grid[row * columns + col] = value;
    }
  }
  return grid;
}

function paperAxis(length: number, tiles: number) {
  const start = new Int32Array(length);
  const mix = new Float32Array(length);
  if (tiles === 1) return { start, mix };
  for (let i = 0; i < length; i++) {
    const position = (i + 0.5) * tiles / length - 0.5;
    start[i] = Math.max(0, Math.min(tiles - 2, Math.floor(position)));
    // Continue the lighting gradient to the edges instead of flattening the outer tiles.
    mix[i] = position - start[i];
  }
  return { start, mix };
}

function inkBounds(data: Uint8ClampedArray, visited: Uint8Array, width: number, height: number): InkBox | null {
  visited.fill(0);
  let queue: Uint32Array | undefined;
  let left = width, right = -1, top = height, bottom = -1;
  const substantial = Math.max(4, Math.min(13, Math.round(Math.min(width, height) / 8)));
  for (let i = 0; i < visited.length; i++) {
    if (visited[i] || !data[i * 4 + 3]) continue;
    queue ??= new Uint32Array(visited.length);
    queue[0] = i;
    visited[i] = 1;
    let count = 1, peak = 0;
    let x0 = width, x1 = -1, y0 = height, y1 = -1;
    for (let read = 0; read < count; read++) {
      const pixel = queue[read];
      const x = pixel % width;
      const y = (pixel - x) / width;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
      peak = Math.max(peak, data[pixel * 4 + 3]);
      for (let ny = Math.max(0, y - 1); ny <= Math.min(height - 1, y + 1); ny++) {
        const end = ny * width + Math.min(width - 1, x + 1);
        for (let next = ny * width + Math.max(0, x - 1); next <= end; next++) {
          if (!visited[next] && data[next * 4 + 3]) {
            visited[next] = 1;
            queue[count++] = next;
          }
        }
      }
    }
    if (peak < 32 || count < 4) {
      for (let j = 0; j < count; j++) data[queue[j] * 4 + 3] = 0;
    } else if (count < substantial) {
      for (let j = 0; j < count; j++) visited[queue[j]] = 2;
    } else {
      left = Math.min(left, x0);
      right = Math.max(right, x1);
      top = Math.min(top, y0);
      bottom = Math.max(bottom, y1);
    }
  }
  // Small marks can belong to the writing, such as a dot just above a letter.
  const hasInk = right >= 0;
  const near = Math.max(4, Math.round(Math.min(width, height) / 20));
  const nearby = { left: left - near, right: right + near, top: top - near, bottom: bottom + near };
  for (let i = 0; i < visited.length; i++) {
    if (visited[i] !== 2) continue;
    const x = i % width;
    const y = (i - x) / width;
    if (hasInk && x >= nearby.left && x <= nearby.right && y >= nearby.top && y <= nearby.bottom) {
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    } else {
      data[i * 4 + 3] = 0;
    }
  }
  return hasInk ? { x: left, y: top, width: right - left + 1, height: bottom - top + 1 } : null;
}

export function pixelLight({ data, width, height }: Pixels) {
  const light = new Uint8Array(width * height);
  for (let i = 0; i < light.length; i++) {
    const p = i * 4;
    const luma = (54 * data[p] + 183 * data[p + 1] + 19 * data[p + 2]) / 256;
    light[i] = Math.round(255 - (255 - luma) * data[p + 3] / 255);
  }
  return light;
}

export function paperBrightness(light: Uint8Array, width: number, height: number) {
  const tile = Math.max(16, Math.round(Math.min(width, height) / 6));
  const columns = Math.max(1, Math.round(width / tile));
  const rows = Math.max(1, Math.round(height / tile));
  const grid = paperGrid(light, width, height, columns, rows);
  const horizontal = paperAxis(width, columns);
  const vertical = paperAxis(height, rows);
  const across = columns > 1 ? 1 : 0;
  const down = rows > 1 ? columns : 0;
  return (x: number, y: number) => {
    const cell = vertical.start[y] * columns + horizontal.start[x];
    const u = horizontal.mix[x], v = vertical.mix[y];
    const upper = grid[cell] + (grid[cell + across] - grid[cell]) * u;
    const lower = grid[cell + down] + (grid[cell + down + across] - grid[cell + down]) * u;
    return Math.min(255, upper + (lower - upper) * v);
  };
}

export function cleanInk(pixels: Pixels, { kind, strength, color }: InkOptions) {
  const { data, width, height } = pixels;
  const output = new Uint8ClampedArray(data.length);
  if (width < 1 || height < 1) return { data: output, box: null };
  const light = pixelLight(pixels);
  const paperAt = paperBrightness(light, width, height);
  const level = Math.max(0, Math.min(100, strength));
  const floor = kind === "thumb" ? 10 + level * 0.16 : 10 + level * 0.36;
  const range = kind === "thumb" ? 112 : 91;

  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i++) {
      const p = i * 4;
      const paper = paperAt(x, y);
      const contrast = (paper - light[i]) * 255 / Math.max(64, paper);
      if (contrast <= floor || !data[p + 3]) continue;
      const coverage = Math.min(1, (contrast - floor) / range);
      output[p + 3] = 255 * coverage * coverage * (3 - 2 * coverage);
      if (color === "keep") {
        output[p] = data[p];
        output[p + 1] = data[p + 1];
        output[p + 2] = data[p + 2];
      } else if (color === "blue") {
        output[p] = 22;
        output[p + 1] = 43;
        output[p + 2] = 145;
      }
    }
  }
  return { data: output, box: inkBounds(output, light, width, height) };
}
