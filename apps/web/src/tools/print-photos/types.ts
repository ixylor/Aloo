import { maxPhotos, maxPrintCopies, maxPrintPages, photoPages, type PrintOptions, type PrintPhoto } from "../../lib/print-photos";
import { checkPaperPixels, mmToPixels, type Size } from "../../lib/print-sheet";

export interface PrintRequest {
  photos: (PrintPhoto & { file: File })[];
  paper: Size;
  options: PrintOptions;
  monochrome: boolean;
}

export function planPrintPhotos({ photos, paper, options }: PrintRequest) {
  if (photos.length > maxPhotos || photos.some(({ copies }) =>
    !Number.isInteger(copies) || copies < 1 || copies > maxPrintCopies)) {
    throw new Error("Choose up to 100 photos and enter 1 to 50 copies per photo.");
  }
  checkPaperPixels(paper);
  if (options.layout === "size" && options.size &&
    Math.min(mmToPixels(options.size.width), mmToPixels(options.size.height)) < 1) {
    throw new Error("Choose a larger photo size.");
  }
  const plan = photoPages(photos, paper, options);
  if (!plan.pages.length) {
    throw new Error(options.layout === "size" ? "This photo size does not fit on this paper."
      : "Choose larger paper, fewer photos per page, or less space between photos.");
  }
  if (plan.pages.length > maxPrintPages) {
    throw new Error("These photos need more than 50 pages. Choose fewer copies or put more photos on each page.");
  }
  return plan;
}
