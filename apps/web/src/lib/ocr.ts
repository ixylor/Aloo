/**
 * Helpers for the tools that read text in pictures (OCR PDF, Image to text): language choices,
 * gray pixels for the reader, and the invisible text layer put over scanned PDF pages.
 */

/** The language choices offered, and the language files each one needs. */
export const ocrLanguages = {
  eng: { label: "English", files: ["eng"] },
  hin: { label: "Hindi", files: ["hin"] },
  "eng+hin": { label: "English + Hindi", files: ["eng", "hin"] },
} as const;
export type OcrLanguage = keyof typeof ocrLanguages;

export const isOcrLanguage = (value: unknown): value is OcrLanguage =>
  typeof value === "string" && Object.hasOwn(ocrLanguages, value);

/** Resolution pages are drawn at before they are read. */
export const ocrDpi = 300;

/**
 * Gray pixels (1 byte each) from RGBA pixels, using the usual brightness weights. Transparent
 * pixels count as white, like paper.
 */
export function toGray(rgba: Uint8Array | Uint8ClampedArray, width: number, height: number): Uint8Array {
  const count = width * height;
  if (!Number.isInteger(count) || count < 0 || rgba.length < count * 4) throw new RangeError("Bad picture size.");
  const gray = new Uint8Array(count);
  for (let i = 0, j = 0; i < count; i++, j += 4) {
    const alpha = rgba[j + 3]!;
    const value = (rgba[j]! * 299 + rgba[j + 1]! * 587 + rgba[j + 2]! * 114) / 1000;
    gray[i] = Math.min(255, Math.round(value * alpha / 255 + 255 - alpha));
  }
  return gray;
}

/** A word read from a picture: its text and box in pixels from the top left corner. */
export interface LayerWord {
  text: string;
  left: number;
  top: number;
  right: number;
  bottom: number;
  line: number;
  baseline: { x1: number; y1: number; x2: number; y2: number };
}

const number = (value: number) => {
  const rounded = Math.round(value * 100) / 100;
  return Object.is(rounded, -0) ? "0" : String(rounded);
};

/** UTF-16 code units as big-endian hex, the codes of the /AllooText font. */
function hex(text: string) {
  let out = "";
  for (let i = 0; i < text.length; i++) out += text.charCodeAt(i).toString(16).padStart(4, "0").toUpperCase();
  return out;
}

/**
 * PDF page content that draws `words` as invisible text (render mode 3) with the /AllooText
 * font, in a space of `width` x `height` units with the origin at the bottom left (the picture
 * the words were read from, turned upright). Each word is stretched to fill its box, and words
 * on a line are followed by a space so copied text keeps its gaps. Returns ASCII bytes.
 */
export function textLayerContent(words: readonly LayerWord[], width: number, height: number): Uint8Array {
  const lines = new Map<number, LayerWord[]>();
  for (const word of words) {
    if (!word.text.trim() || !(word.right > word.left) || !(word.bottom > word.top)) continue;
    if (word.left < 0 || word.top < 0 || word.right > width || word.bottom > height) continue;
    const line = lines.get(word.line);
    if (line) line.push(word);
    else lines.set(word.line, [word]);
  }
  const parts: string[] = [];
  for (const line of lines.values()) {
    line.sort((a, b) => a.left - b.left);
    parts.push("BT 3 Tr");
    line.forEach((word, index) => {
      const next = line[index + 1];
      const text = next ? word.text + " " : word.text;
      const { x1, y1, x2, y2 } = word.baseline;
      // The line's baseline under the word's left edge, kept inside the word's box.
      let baseline = x2 !== x1 ? y1 + (y2 - y1) * (word.left - x1) / (x2 - x1) : y1;
      if (!Number.isFinite(baseline) || baseline < word.top || baseline > word.bottom) baseline = word.bottom;
      const size = Math.max(1, baseline - word.top, (word.bottom - word.top) * 0.6);
      const span = next && next.left > word.right ? next.left - word.left : word.right - word.left;
      // Each code is half an em wide.
      const stretch = 100 * span / (text.length * size * 0.5);
      parts.push(`/AllooText ${number(size)} Tf ${number(stretch)} Tz 1 0 0 1 ${number(word.left)} ${number(height - baseline)} Tm <${hex(text)}> Tj`);
    });
    parts.push("ET");
  }
  const content = parts.join("\n");
  const bytes = new Uint8Array(content.length);
  for (let i = 0; i < content.length; i++) bytes[i] = content.charCodeAt(i);
  return bytes;
}

/** True when a page's own text (lines from the PDF) has letters or digits: it is not only a picture. */
export function hasOwnText(lines: readonly { text: string }[]) {
  return lines.some(({ text }) => /[\p{L}\p{N}]/u.test(text));
}

/** The text of several pages for a .txt file: pages are separated by a blank line. */
export function pagesText(pages: readonly string[]) {
  const parts = pages.map((text) => text.replace(/\s+$/u, "")).filter((text) => text);
  return parts.length ? parts.join("\n\n") + "\n" : "";
}

/** "scan.pdf" → "scan (searchable).pdf" or "scan.txt". */
export function ocrFileName(name: string, kind: "pdf" | "txt") {
  const base = name.replace(/\.[^.]*$/, "") || "text";
  return kind === "pdf" ? `${base} (searchable).pdf` : `${base}.txt`;
}

