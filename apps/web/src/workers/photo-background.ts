interface ColourBin { red: number; green: number; blue: number; count: number }

// Find a light colour that covers a substantial part of the border, then only
// brighten pixels connected to that border and close to its colour.
type Colour = readonly [number, number, number];
const white: Colour = [255, 255, 255];

export function whitenBackground(image: ImageData) {
  replacePlainBackground(image, white, false);
}

export function whitenSignaturePaper(image: ImageData) {
  return changeBackground(image, white, true, true);
}

export function replacePlainBackground(image: ImageData, target: Colour, plainOnly = true) {
  return changeBackground(image, target, plainOnly, false);
}

function changeBackground({ data, width, height }: ImageData, target: Colour, plainOnly: boolean, paper: boolean) {
  const bins = new Map<number, ColourBin>();
  const border: number[] = [];
  for (let x = 0; x < width; x++) {
    border.push(x);
    if (height > 1) border.push((height - 1) * width + x);
  }
  for (let y = 1; y < height - 1; y++) {
    border.push(y * width);
    if (width > 1) border.push(y * width + width - 1);
  }

  let dominant: ColourBin | undefined;
  for (const pixel of border) {
    const i = pixel * 4;
    const [red, green, blue] = [data[i], data[i + 1], data[i + 2]];
    if (!plainOnly && (Math.min(red, green, blue) < 165 || Math.max(red, green, blue) < 195)) continue;
    if (paper && (Math.min(red, green, blue) < 165 || Math.max(red, green, blue) - Math.min(red, green, blue) > 35)) continue;
    const key = ((red >> 5) << 6) | ((green >> 5) << 3) | (blue >> 5);
    const bin = bins.get(key) ?? { red: 0, green: 0, blue: 0, count: 0 };
    bin.red += red;
    bin.green += green;
    bin.blue += blue;
    bin.count++;
    bins.set(key, bin);
    if (!dominant || bin.count > dominant.count) dominant = bin;
  }
  if (!dominant || dominant.count < border.length * (plainOnly ? 0.5 : 0.25)) return false;

  const red = dominant.red / dominant.count;
  const green = dominant.green / dominant.count;
  const blue = dominant.blue / dominant.count;
  if (paper) {
    brightenPaper(data, [red, green, blue]);
    return true;
  }
  const pixels = width * height;
  // Brightness of the untouched photo, used to find edges such as the outline of a face.
  const light = new Uint8Array(pixels);
  for (let pixel = 0, i = 0; pixel < pixels; pixel++, i += 4) {
    light[pixel] = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
  }
  const visited = new Uint8Array(pixels);
  const queue = new Uint32Array(pixels);
  let end = 0;
  // Colour distance from the backdrop: full white inside `inner`, fading out by `outer`.
  const inner = 14;
  const outer = 40;
  // Largest allowed change in tint (red-green and green-blue balance) from the backdrop,
  // so warm skin tones are kept even when they are as light as the backdrop.
  const maxTint = 16;
  // Stop spreading where brightness jumps this much between neighbours.
  const maxEdge = 24;

  function edge(pixel: number, x: number) {
    const value = light[pixel];
    let step = 0;
    if (x > 0) step = Math.max(step, Math.abs(value - light[pixel - 1]));
    if (x < width - 1) step = Math.max(step, Math.abs(value - light[pixel + 1]));
    if (pixel >= width) step = Math.max(step, Math.abs(value - light[pixel - width]));
    if (pixel < pixels - width) step = Math.max(step, Math.abs(value - light[pixel + width]));
    return step;
  }

  function visit(pixel: number) {
    if (visited[pixel]) return;
    visited[pixel] = 1;
    const i = pixel * 4;
    const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
    const distance = (r - red) ** 2 + (g - green) ** 2 + (b - blue) ** 2;
    if (distance >= outer ** 2) return;
    const tint = Math.abs((r - g) - (red - green)) + Math.abs((g - b) - (green - blue));
    if (tint > maxTint) return;
    const fraction = Math.min(1, (outer - Math.sqrt(distance)) / (outer - inner));
    const blend = fraction * fraction * (3 - 2 * fraction);
    for (let channel = i; channel < i + 3; channel++) {
      data[channel] += (target[channel - i] - data[channel]) * blend;
    }
    // Pixels on a strong edge are whitened but do not spread further.
    if (edge(pixel, pixel % width) <= maxEdge) queue[end++] = pixel;
  }

  for (const pixel of border) visit(pixel);
  for (let start = 0; start < end; start++) {
    const pixel = queue[start];
    const x = pixel % width;
    if (x > 0) visit(pixel - 1);
    if (x < width - 1) visit(pixel + 1);
    if (pixel >= width) visit(pixel - width);
    if (pixel < pixels - width) visit(pixel + width);
  }
  return true;
}

function brightenPaper(data: Uint8ClampedArray, [red, green, blue]: Colour) {
  const shadow = Math.min(red, green, blue) - 42;
  const maxTint = 20;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const tint = Math.abs((r - g) - (red - green)) + Math.abs((g - b) - (green - blue));
    if (tint > maxTint) continue;
    // Clean light paper inside loops as well as at the edges. Dark ink stays dark.
    const blend = Math.max(0, Math.min(1, (Math.min(r, g, b) - shadow + 25) / 25));
    for (let channel = i; channel < i + 3; channel++) {
      data[channel] += (255 - data[channel]) * blend;
    }
  }
}
