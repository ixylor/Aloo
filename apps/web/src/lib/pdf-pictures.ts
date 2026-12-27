/** Save pictures from a PDF: which pictures to save, their file names, and reading them out. */
import type { SavedPicture, SkipReason } from "../../../../engines/pdfedit/js/pdfedit";
import { encodePng, withAlpha } from "./png";

/** Pictures smaller than this on either side (lines, dots, spacers) are left out unless asked for. */
export const tinySide = 16;

export const skipText: Record<SkipReason, string> = {
  jpeg2000: "in JPEG 2000 format, which can't be read here yet",
  jbig2: "black and white scans in JBIG2 format, which can't be read here yet",
  cmyk: "in print colours (CMYK), which can't be converted here yet",
  other: "in a less common picture format",
  "too-large": "larger than 50 megapixels",
};

export interface PicturePlan { save: SavedPicture[]; tiny: number; skipped: SavedPicture[] }

/** Splits the pictures into those to save, tiny ones left out, and ones that can't be read. */
export function planPictures(pictures: readonly SavedPicture[], includeTiny: boolean): PicturePlan {
  const plan: PicturePlan = { save: [], tiny: 0, skipped: [] };
  for (const picture of pictures) {
    if (!picture.kind) plan.skipped.push(picture);
    else if (!includeTiny && (picture.width < tinySide || picture.height < tinySide)) plan.tiny++;
    else plan.save.push(picture);
  }
  return plan;
}

/** "report-page-3-1.jpg": the PDF's name, the first page that shows it and its number on that page. */
export function pictureNames(baseName: string, pictures: readonly SavedPicture[]) {
  const perPage = new Map<number, number>();
  return pictures.map((picture) => {
    const count = (perPage.get(picture.page) ?? 0) + 1;
    perPage.set(picture.page, count);
    return `${baseName}-page-${picture.page}-${count}.${picture.kind === "jpeg" ? "jpg" : "png"}`;
  });
}

/** "2 pictures were skipped: 1 in print colours (CMYK)… (page 4); …" or "" when none. */
export function skippedSummary(skipped: readonly SavedPicture[]) {
  if (!skipped.length) return "";
  const groups = new Map<SkipReason, number[]>();
  for (const picture of skipped) {
    const reason = picture.skipped ?? "other";
    groups.set(reason, [...(groups.get(reason) ?? []), picture.page]);
  }
  const parts = [...groups].map(([reason, pages]) => {
    const unique = [...new Set(pages)];
    const where = unique.length > 5 ? `${unique.length} pages` : `${unique.length === 1 ? "page" : "pages"} ${unique.join(", ")}`;
    return `${pages.length} ${skipText[reason]} (${where})`;
  });
  return `${skipped.length} ${skipped.length === 1 ? "picture was" : "pictures were"} skipped: ${parts.join("; ")}.`;
}

/** What reading a picture needs from the engine. */
export interface PictureReader {
  pictureData(index: number): Uint8Array;
  pictureMask(index: number): Uint8Array;
}

/** The picture as a file: its own JPEG bytes, or a PNG (with transparency when it has a mask). */
export async function pictureFile(engine: PictureReader, picture: SavedPicture): Promise<Blob> {
  const data = engine.pictureData(picture.index);
  if (picture.kind === "jpeg") return new Blob([data as Uint8Array<ArrayBuffer>], { type: "image/jpeg" });
  if (picture.hasMask) {
    const mask = engine.pictureMask(picture.index);
    const pixels = withAlpha(data, picture.width, picture.height, picture.components, mask, picture.maskWidth, picture.maskHeight);
    return encodePng(pixels, picture.width, picture.height, picture.components === 1 ? 2 : 4);
  }
  return encodePng(data, picture.width, picture.height, picture.components);
}
