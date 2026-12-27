interface ColourBin { red: number; green: number; blue: number; count: number }
type Colour = readonly [number, number, number];

export function whitenSignaturePaper({ data, width, height }: ImageData) {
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
    if (Math.min(red, green, blue) < 165 || Math.max(red, green, blue) - Math.min(red, green, blue) > 35) continue;
    const key = ((red >> 5) << 6) | ((green >> 5) << 3) | (blue >> 5);
    const bin = bins.get(key) ?? { red: 0, green: 0, blue: 0, count: 0 };
    bin.red += red;
    bin.green += green;
    bin.blue += blue;
    bin.count++;
    bins.set(key, bin);
    if (!dominant || bin.count > dominant.count) dominant = bin;
  }
  if (!dominant || dominant.count < border.length * 0.5) return false;
  brightenPaper(data, [dominant.red / dominant.count, dominant.green / dominant.count, dominant.blue / dominant.count]);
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
