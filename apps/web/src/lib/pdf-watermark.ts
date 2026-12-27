/**
 * Add watermark to PDF: where the marks go on each page and the page content that draws them.
 * Positions come from the image watermark layout (`markPlaces`), worked out on the page as it is
 * shown (top-left origin, as on screen) and turned into PDF points (bottom-left origin).
 */
import type { Stamp, StampPicture } from "../../../../engines/pdfedit/js/pdfedit";
import { markPlaces, markSpots, type MarkSpot } from "./watermark";
import { capHeight, isPlainText, num, pdfString, rgb, textWidth } from "./pdf-stamp";

export { markSpots, type MarkSpot };

export interface WatermarkOptions {
  /** Where on the page, or tiled across it. */
  spot: MarkSpot;
  tiled: boolean;
  /** Turned anticlockwise, in degrees (-90 to 90). */
  angle: number;
  /** 0 (clear) to 1 (solid). */
  opacity: number;
}

/** Text in the built-in font. */
export interface TextMark { kind: "text"; text: string; size: number; colour: string }
/**
 * A picture (a logo, or text in any script drawn as a picture): `width` in points, or a share
 * of each page's width; its height follows the picture's shape.
 */
export interface PictureMark { kind: "picture"; picture: StampPicture; width: number | { share: number } }
export type Mark = TextMark | PictureMark;

export const watermarkLimits = { minSize: 6, maxSize: 200, maxText: 100 } as const;

/** Checks the text for a text mark; `plain` is false when it needs to be drawn as a picture. */
export function checkText(text: string) {
  const trimmed = text.trim();
  if (!trimmed) return { problem: "Type the watermark text." } as const;
  if ([...trimmed].length > watermarkLimits.maxText) return { problem: `Use up to ${watermarkLimits.maxText} letters.` } as const;
  return { text: trimmed, plain: isPlainText(trimmed) } as const;
}

/** The mark's own size in points on a page `pageWidth` wide, before it is fitted to the page. */
function markSize(mark: Mark, pageWidth: number) {
  if (mark.kind === "text") return { width: Math.max(1, textWidth(mark.text, mark.size)), height: mark.size };
  const width = typeof mark.width === "number" ? mark.width : mark.width.share * pageWidth;
  return { width, height: width * mark.picture.height / mark.picture.width };
}

/** Content that draws the mark centred on the origin, `scale` times its own size. */
function drawMark(mark: Mark, own: { width: number; height: number }, scale: number) {
  if (mark.kind === "text") {
    const size = mark.size * scale;
    const width = textWidth(mark.text, size);
    return `BT /AllooF ${num(size)} Tf ${rgb(mark.colour)} rg ${num(-width / 2)} ${num(-size * capHeight / 2)} Td ${pdfString(mark.text)} Tj ET`;
  }
  const { width, height } = own;
  return `${num(width * scale)} 0 0 ${num(height * scale)} ${num(-width * scale / 2)} ${num(-height * scale / 2)} cm /AllooP0 Do`;
}

/**
 * Page content for one page of `width` x `height` points (as shown): the mark at its spot, or
 * tiled. A mark bigger than the page is shrunk to fit.
 */
export function watermarkContent(page: { width: number; height: number }, mark: Mark, options: WatermarkOptions) {
  if (!(page.width > 0 && page.height > 0)) return "";
  const own = markSize(mark, page.width);
  if (!(own.width > 0 && own.height > 0)) throw new Error("Choose a bigger watermark.");
  const places = markPlaces(page, own.width / own.height, {
    spot: options.spot, size: own.width / page.width * 100, angle: -options.angle, repeat: options.tiled,
  });
  const turn = options.angle * Math.PI / 180;
  const cos = Math.cos(turn), sin = Math.sin(turn);
  const parts = ["/AllooA0 gs"];
  for (const place of places) {
    const scale = place.width / own.width;
    parts.push(`q ${num(cos)} ${num(sin)} ${num(-sin)} ${num(cos)} ${num(place.x)} ${num(page.height - place.y)} cm ${drawMark(mark, own, scale)} Q`);
  }
  return parts.join("\n");
}

/** The stamp for the chosen pages (counted from 0), with page sizes as shown. */
export function watermarkStamp(sizes: { width: number; height: number }[], pages: number[], mark: Mark, options: WatermarkOptions): Stamp {
  if (!(options.opacity >= 0 && options.opacity <= 1)) throw new Error("Choose how see-through the watermark is.");
  if (!Number.isFinite(options.angle) || Math.abs(options.angle) > 90) throw new Error("Choose an angle from -90° to 90°.");
  if (mark.kind === "text" && !(mark.size >= watermarkLimits.minSize && mark.size <= watermarkLimits.maxSize)) {
    throw new Error(`Choose a text size from ${watermarkLimits.minSize} to ${watermarkLimits.maxSize}.`);
  }
  if (mark.kind === "text" && !isPlainText(mark.text)) throw new Error("This text needs to be drawn as a picture.");
  return {
    levels: [options.opacity],
    pictures: mark.kind === "picture" ? [mark.picture] : [],
    pages: pages.map((page) => ({ page, content: watermarkContent(sizes[page], mark, options) })),
  };
}
