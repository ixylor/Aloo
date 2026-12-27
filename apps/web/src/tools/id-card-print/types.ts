import type { CardLayout } from "../../lib/card-sheet";
import type { Size, Spacing } from "../../lib/print-sheet";
import type { Corners } from "../../lib/warp";

export interface CardPhoto {
  file: File;
  pdfPage?: boolean;
  turns: number;
  corners: Corners;
}

export interface PdfPagePreviewRequest { bitmap: ImageBitmap; name: string }
export interface PhotoPreview extends Size { blob: Blob }
export interface PdfPagePreview extends PhotoPreview { file: File }

export interface CardJob {
  front: CardPhoto;
  back?: CardPhoto;
  copies: number;
}

export interface CardRequest extends Spacing {
  cards: CardJob[];
  paper: Size;
  mode: CardLayout;
  blackAndWhite: boolean;
  brighten: boolean;
  cuttingLines: boolean;
}
