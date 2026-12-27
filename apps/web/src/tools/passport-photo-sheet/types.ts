import type { Size } from "../../lib/photo-sheet";
import type { Position } from "../shared/crop-frame";
import type { SheetOutput } from "../shared/sheet-types";

export interface PersonPhoto {
  file: File;
  position: Position;
  zoom: number;
  name: string;
  date: string;
}

export interface SheetRequest {
  people: PersonPhoto[];
  counts: number[];
  photo: Size;
  paper: Size;
  gap: number;
  margin: number;
  cuttingLines: boolean;
  background: "keep" | "white" | "blue";
}

export interface SheetResult extends SheetOutput {
  unchangedBackdrops: string[];
}
