let graphemes: Intl.Segmenter | undefined;

export function wrapText(text: string, width: number, measure: (text: string) => number): string[] {
  if (!text.trim()) return [];
  const lines: string[] = [];
  for (const paragraph of text.split(/\r\n?|\n/)) {
    let line = "";
    for (const word of paragraph.trim().split(/\s+/)) {
      const joined = line ? `${line} ${word}` : word;
      if (measure(joined) <= width) {
        line = joined;
        continue;
      }
      if (line) lines.push(line);
      line = "";
      if (measure(word) <= width) {
        line = word;
        continue;
      }
      graphemes ??= new Intl.Segmenter(undefined, { granularity: "grapheme" });
      for (const { segment } of graphemes.segment(word)) {
        if (line && measure(line + segment) > width) {
          lines.push(line);
          line = "";
        }
        line += segment;
      }
    }
    lines.push(line);
  }
  return lines;
}

interface Size { width: number; height: number }

export function containBox(photo: Size, frame: Size) {
  const scale = Math.min(frame.width / photo.width, frame.height / photo.height);
  const width = photo.width * scale;
  const height = photo.height * scale;
  return { x: (frame.width - width) / 2, y: (frame.height - height) / 2, width, height };
}

export const socialSizes = [
  { id: "square", name: "Square post", width: 1080, height: 1080 },
  { id: "portrait", name: "Portrait post", width: 1080, height: 1350 },
  { id: "story", name: "Story or status", width: 1080, height: 1920 },
  { id: "wide", name: "Wide post", width: 1200, height: 630 },
  { id: "cover", name: "Video cover", width: 1280, height: 720 },
  { id: "profile", name: "Profile photo", width: 640, height: 640 },
  { id: "banner", name: "Channel banner", width: 2560, height: 1440 },
] as const;

// Three separable box passes approximate a smooth blur. Keep colours premultiplied
// through all passes so transparent pixels cannot darken their neighbours.
export function blurPixels(data: Uint8ClampedArray | Float32Array, width: number, height: number, radius: number) {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1
    || data.length !== width * height * 4 || !Number.isFinite(radius) || radius < 0) {
    throw new RangeError("Invalid blur size or radius.");
  }
  const r = Math.min(Number.MAX_SAFE_INTEGER, Math.round(radius));
  if (r === 0) return;
  const pixels = data instanceof Float32Array ? data : new Float32Array(data);
  for (let i = 0; i < pixels.length; i += 4) {
    const alpha = pixels[i + 3] / 255;
    for (let c = 0; c < 3; c++) pixels[i + c] *= alpha;
  }

  const line = new Float32Array(Math.max(width, height));
  const count = 2 * r + 1;
  function pass(length: number, stride: number, lines: number, step: number) {
    const last = length - 1;
    for (let start = 0; start < lines * step; start += step) {
      for (let c = 0; c < 4; c++) {
        const offset = start + c;
        for (let p = 0; p < length; p++) line[p] = pixels[offset + p * stride];
        let sum = (r + 1) * line[0] + Math.max(0, r - last) * line[last];
        for (let p = 1; p <= Math.min(r, last); p++) sum += line[p];
        for (let p = 0; p < length; p++) {
          pixels[offset + p * stride] = sum / count;
          sum += line[Math.min(last, p + r + 1)] - line[Math.max(0, p - r)];
        }
      }
    }
  }

  for (let i = 0; i < 3; i++) {
    pass(width, 4, height, width * 4);
    pass(height, width * 4, width, 4);
  }
  for (let i = 0; i < pixels.length; i += 4) {
    const alpha = Math.max(0, pixels[i + 3]);
    for (let c = 0; c < 3; c++) data[i + c] = alpha ? pixels[i + c] * 255 / alpha : 0;
    data[i + 3] = alpha;
  }
}
