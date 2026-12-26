interface ColourBin { red: number; green: number; blue: number; count: number }

// Find a light colour that covers a substantial part of the border, then only
// brighten pixels connected to that border and close to its colour.
export function whitenBackground({ data, width, height }: ImageData) {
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
    if (Math.min(red, green, blue) < 165 || Math.max(red, green, blue) < 195) continue;
    const key = ((red >> 5) << 6) | ((green >> 5) << 3) | (blue >> 5);
    const bin = bins.get(key) ?? { red: 0, green: 0, blue: 0, count: 0 };
    bin.red += red;
    bin.green += green;
    bin.blue += blue;
    bin.count++;
    bins.set(key, bin);
    if (!dominant || bin.count > dominant.count) dominant = bin;
  }
  if (!dominant || dominant.count < border.length * 0.25) return;

  const red = dominant.red / dominant.count;
  const green = dominant.green / dominant.count;
  const blue = dominant.blue / dominant.count;
  const visited = new Uint8Array(width * height);
  const queue = new Uint32Array(visited.length);
  let end = 0;
  const inner = 18;
  const outer = 55;

  function visit(pixel: number) {
    if (visited[pixel]) return;
    visited[pixel] = 1;
    const i = pixel * 4;
    const distance = (data[i] - red) ** 2 + (data[i + 1] - green) ** 2 + (data[i + 2] - blue) ** 2;
    if (distance >= outer ** 2) return;
    const fraction = Math.min(1, (outer - Math.sqrt(distance)) / (outer - inner));
    const blend = fraction * fraction * (3 - 2 * fraction);
    for (let channel = i; channel < i + 3; channel++) {
      data[channel] += (255 - data[channel]) * blend;
    }
    queue[end++] = pixel;
  }

  for (const pixel of border) visit(pixel);
  for (let start = 0; start < end; start++) {
    const pixel = queue[start];
    const x = pixel % width;
    if (x > 0) visit(pixel - 1);
    if (x < width - 1) visit(pixel + 1);
    if (pixel >= width) visit(pixel - width);
    if (pixel < queue.length - width) visit(pixel + width);
  }
}

