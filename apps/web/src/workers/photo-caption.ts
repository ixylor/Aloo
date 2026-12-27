import { captionLines, type PhotoCaption } from "../lib/photo-caption";
import type { CropRect } from "../tools/shared/crop-frame";

export function addCaption(context: OffscreenCanvasRenderingContext2D, text: PhotoCaption, { x, y, width, height }: CropRect) {
  const lines = captionLines(text);
  if (!lines.length) return;
  const lineHeight = height / lines.length;
  context.fillStyle = "#fff";
  context.fillRect(x, y, width, height);
  context.fillStyle = "#000";
  context.textAlign = "center";
  context.textBaseline = "middle";
  const maxWidth = width * 0.92;
  for (const [index, line] of lines.entries()) {
    const fontSize = Math.max(1, lineHeight * 0.76);
    context.font = `${fontSize}px sans-serif`;
    const fitted = fontSize * maxWidth / context.measureText(line).width;
    context.font = `${Math.max(1, Math.min(fontSize, fitted))}px sans-serif`;
    context.fillText(line, x + width / 2, y + (index + 0.5) * lineHeight, maxWidth);
  }
}
