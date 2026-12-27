import type { Rgb } from "./color";

export type PaletteColor = { rgb: Rgb; share: number };
type Entry = { key: number; channels: [number, number, number]; count: number };

function colorBox(entries: Entry[]) {
  const min = [255, 255, 255], max = [0, 0, 0];
  let count = 0;
  for (const entry of entries) {
    count += entry.count;
    for (let channel = 0; channel < 3; channel++) {
      min[channel] = Math.min(min[channel], entry.channels[channel]);
      max[channel] = Math.max(max[channel], entry.channels[channel]);
    }
  }
  const ranges = max.map((value, channel) => value - min[channel]);
  const range = Math.max(...ranges);
  return { entries, count, range, axis: ranges.indexOf(range) };
}

function split(box: ReturnType<typeof colorBox>) {
  const { entries, axis, count, range } = box;
  entries.sort((a, b) => a.channels[axis] - b.channels[axis] || a.key - b.key);
  let leftCount = 0, median = 1, bestBalance = Infinity, gapCut = 0, largestGap = 1;
  for (let i = 1; i < entries.length; i++) {
    leftCount += entries[i - 1].count;
    const gap = entries[i].channels[axis] - entries[i - 1].channels[axis];
    if (!gap) continue;
    const balance = Math.abs(count - 2 * leftCount);
    if (balance < bestBalance) {
      bestBalance = balance;
      median = i;
    }
    if (gap > largestGap) {
      largestGap = gap;
      gapCut = i;
    }
  }
  // Keep a distant cluster together even when it has few pixels.
  const cut = gapCut && largestGap >= range / 3 ? gapCut : median;
  return [colorBox(entries.slice(0, cut)), colorBox(entries.slice(cut))];
}

function representative({ entries, count }: ReturnType<typeof colorBox>): Rgb {
  let red = 0, green = 0, blue = 0;
  for (const { channels: [r, g, b], count: weight } of entries) {
    red += r * weight;
    green += g * weight;
    blue += b * weight;
  }
  red /= count;
  green /= count;
  blue /= count;
  // Pick an actual colour from this box so representatives from disjoint boxes stay distinct.
  let nearest = entries[0], best = Infinity;
  for (const entry of entries) {
    const [r, g, b] = entry.channels;
    const distance = (r - red) ** 2 + (g - green) ** 2 + (b - blue) ** 2;
    if (distance < best || (distance === best && entry.key < nearest.key)) {
      nearest = entry;
      best = distance;
    }
  }
  const [r, g, b] = nearest.channels;
  return { r, g, b };
}

export function makePalette(rgba: Uint8ClampedArray, count: number): PaletteColor[] {
  if (!Number.isFinite(count) || count < 1) return [];
  const histogram = new Map<number, number>();
  for (let i = 0; i + 3 < rgba.length; i += 4) {
    if (rgba[i + 3] < 128) continue;
    const key = (rgba[i] << 16) | (rgba[i + 1] << 8) | rgba[i + 2];
    histogram.set(key, (histogram.get(key) ?? 0) + 1);
  }
  if (!histogram.size) return [];
  const entries = Array.from(histogram, ([key, count]): Entry => ({
    key, count, channels: [key >>> 16, (key >>> 8) & 255, key & 255],
  }));
  const first = colorBox(entries);
  const boxes = [first];
  const limit = Math.min(entries.length, Math.floor(count));
  while (boxes.length < limit) {
    let next = 0, best = 0;
    for (const [index, box] of boxes.entries()) {
      const score = box.count * box.range;
      if (score > best) {
        next = index;
        best = score;
      }
    }
    boxes.splice(next, 1, ...split(boxes[next]));
  }
  return boxes.map((box) => ({ rgb: representative(box), share: box.count / first.count }))
    .sort((a, b) => b.share - a.share || a.rgb.r - b.rgb.r || a.rgb.g - b.rgb.g || a.rgb.b - b.rgb.b);
}
