/** Each channel is a whole number from 0 to 255. */
export type Rgb = { r: number; g: number; b: number };
type ParsedColor = { rgb: Rgb; adjusted: boolean };
type LinearRgb = [red: number, green: number, blue: number];

const byte = (value: number) => Math.round(Math.min(1, Math.max(0, value)) * 255);
const wrapHue = (degrees: number) => (degrees % 360 + 360) % 360;
const linear = (value: number) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
const srgb = (value: number) => value <= 0.0031308 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - 0.055;

function number(text: string): number {
  return /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(text) ? Number(text) : NaN;
}

function component(text: string, max: number, percentScale = max): number {
  const percent = text.endsWith("%");
  const value = number(percent ? text.slice(0, -1) : text);
  if (percent) return value >= 0 && value <= 100 ? value / 100 * percentScale : NaN;
  return value >= 0 && value <= max && Number.isFinite(value) ? value : NaN;
}

function fromHsl(hue: number, saturation: number, lightness: number): Rgb {
  const amplitude = saturation * Math.min(lightness, 1 - lightness);
  const channel = (offset: number) => {
    const position = (offset + hue / 30) % 12;
    return byte(lightness - amplitude * Math.max(-1, Math.min(position - 3, 9 - position, 1)));
  };
  return { r: channel(0), g: channel(8), b: channel(4) };
}

// Linear sRGB ↔ Oklab matrices published by Björn Ottosson: https://bottosson.github.io/posts/oklab/
function toOklch(rgb: Rgb): string {
  const r = linear(rgb.r / 255), g = linear(rgb.g / 255), b = linear(rgb.b / 255);
  if (rgb.r === rgb.g && rgb.g === rgb.b) {
    const lightness = Number((Math.cbrt(r) * 100).toFixed(2));
    return `oklch(${lightness}% 0 0)`;
  }
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const lightness = Number(((0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s) * 100).toFixed(2));
  const a = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s;
  const labB = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s;
  const chroma = Number(Math.hypot(a, labB).toFixed(5));
  const hue = Number(wrapHue(Math.atan2(labB, a) * 180 / Math.PI).toFixed(2)) % 360;
  return `oklch(${lightness}% ${chroma} ${hue})`;
}

function oklabToLinear(lightness: number, a: number, b: number): LinearRgb {
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.2914855480 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
  ];
}

function fromOklch(lightness: number, chroma: number, hue: number): ParsedColor {
  const radians = hue * Math.PI / 180;
  const cos = Math.cos(radians), sin = Math.sin(radians);
  const convert = (c: number) => oklabToLinear(lightness, c * cos, c * sin);
  // Allow for the precision of the written OKLCH and the matrix coefficients.
  const inGamut = ([r, g, b]: LinearRgb) => Math.min(r, g, b) >= -1e-3 && Math.max(r, g, b) <= 1 + 1e-3;
  // All sRGB colours have chroma below 1. This also bounds the search for very large inputs.
  let upper = Math.min(chroma, 1);
  let chosen = convert(upper);
  const adjusted = !inGamut(chosen);
  if (adjusted) {
    let lower = 0;
    chosen = convert(lower);
    for (let step = 0; step < 24; step++) {
      const middle = (lower + upper) / 2;
      const candidate = convert(middle);
      if (inGamut(candidate)) {
        lower = middle;
        chosen = candidate;
      } else {
        upper = middle;
      }
    }
  }
  const [r, g, b] = chosen;
  return { rgb: { r: byte(srgb(r)), g: byte(srgb(g)), b: byte(srgb(b)) }, adjusted };
}

export function parseColor(text: string): ParsedColor | null {
  const value = text.trim().toLowerCase();
  const hex = /^#?([\da-f]{3}|[\da-f]{6})$/.exec(value)?.[1];
  if (hex) {
    const digits = hex.length === 3 ? hex.replace(/./g, "$&$&") : hex;
    return { rgb: { r: parseInt(digits.slice(0, 2), 16), g: parseInt(digits.slice(2, 4), 16), b: parseInt(digits.slice(4), 16) }, adjusted: false };
  }

  const call = /^(rgb|hsl|oklch|cmyk)\(([^()]*)\)$/.exec(value);
  if (!call && !value.includes(",")) return null;
  const kind = call?.[1] ?? "rgb";
  const body = (call?.[2] ?? value).trim();
  const parts = body.includes(",") ? body.split(/\s*,\s*/) : body.split(/\s+/);
  if (parts.length !== (kind === "cmyk" ? 4 : 3)) return null;
  const [first, second, third] = parts;

  if (kind === "rgb") {
    const [r, g, b] = parts.map((part) => component(part, 255));
    if (![r, g, b].every(Number.isFinite)) return null;
    return { rgb: { r: Math.round(r), g: Math.round(g), b: Math.round(b) }, adjusted: false };
  }
  if (kind === "cmyk") {
    const [c, m, y, k] = parts.map((part) => component(part, 100) / 100);
    if (![c, m, y, k].every(Number.isFinite)) return null;
    return { rgb: { r: byte((1 - c) * (1 - k)), g: byte((1 - m) * (1 - k)), b: byte((1 - y) * (1 - k)) }, adjusted: false };
  }
  if (kind === "hsl") {
    if (!second.endsWith("%") || !third.endsWith("%")) return null;
    const hue = number(first.replace(/deg$/, ""));
    const saturation = component(second, 1), lightness = component(third, 1);
    if (![hue, saturation, lightness].every(Number.isFinite)) return null;
    return { rgb: fromHsl(wrapHue(hue), saturation, lightness), adjusted: false };
  }

  const lightness = component(first, 1), chroma = component(second, Infinity, 0.4);
  const hue = number(third.replace(/deg$/, ""));
  if (![lightness, chroma, hue].every(Number.isFinite)) return null;
  return fromOklch(lightness, chroma, wrapHue(hue));
}

export function formatColor(color: Rgb) {
  const { r, g, b } = color;
  const red = r / 255, green = g / 255, blue = b / 255;
  const max = Math.max(red, green, blue), min = Math.min(red, green, blue);
  const spread = max - min;
  const lightness = (max + min) / 2;
  const saturation = spread ? spread / (1 - Math.abs(2 * lightness - 1)) : 0;
  let hue = 0;
  if (spread) {
    if (max === red) hue = (green - blue) / spread;
    else if (max === green) hue = (blue - red) / spread + 2;
    else hue = (red - green) / spread + 4;
  }
  const percent = (value: number) => `${Math.round(value * 100)}%`;
  const inks = max ? [1 - red / max, 1 - green / max, 1 - blue / max] : [0, 0, 0];
  return {
    hex: `#${[r, g, b].map((channel) => channel.toString(16).padStart(2, "0")).join("")}`,
    rgb: `rgb(${r}, ${g}, ${b})`,
    hsl: `hsl(${Math.round(wrapHue(hue * 60)) % 360}, ${percent(saturation)}, ${percent(lightness)})`,
    oklch: toOklch(color),
    cmyk: `cmyk(${[...inks, 1 - max].map(percent).join(", ")})`,
  };
}

function luminance({ r, g, b }: Rgb): number {
  return 0.2126 * linear(r / 255) + 0.7152 * linear(g / 255) + 0.0722 * linear(b / 255);
}

export function contrastRatio(a: Rgb, b: Rgb): number {
  const first = luminance(a), second = luminance(b);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

export function contrast(text: Rgb, background: Rgb) {
  const ratio = contrastRatio(text, background);
  return {
    ratio: (Math.floor(ratio * 100) / 100).toFixed(2),
    normalAA: ratio >= 4.5,
    normalAAA: ratio >= 7,
    largeAA: ratio >= 3,
    largeAAA: ratio >= 4.5,
  };
}
