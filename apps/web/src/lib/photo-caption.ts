export type CaptionLines = 0 | 1 | 2;

export interface PhotoCaption {
  name: string;
  date: string;
}

export function captionLines({ name, date }: PhotoCaption) {
  return [name.trim(), date.trim()].filter(Boolean);
}

export function captionHeight(height: number, lines: CaptionLines) {
  return Math.ceil(height * (lines === 2 ? 0.18 : lines === 1 ? 0.11 : 0));
}
