import type { CardLayout } from "../../lib/card-sheet";
import type { Size, Spacing } from "../../lib/print-sheet";
import type { Corners } from "../../lib/warp";

export interface CardPhoto {
  file: File;
  turns: number;
  corners: Corners;
}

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
