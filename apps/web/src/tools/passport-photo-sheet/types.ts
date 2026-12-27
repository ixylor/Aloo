import type { Size } from "../../lib/photo-sheet";
import type { Position } from "../shared/crop-frame";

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

export interface SheetResult {
  paper: Size;
  sheets: Blob[];
  unchangedBackdrops: string[];
}

export interface SheetExport {
  paper: Size;
  sheets: Blob[];
  format: "pdf" | "zip";
}
