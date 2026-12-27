import type { Size } from "../../lib/photo-sheet";
import type { Position } from "../shared/crop-frame";
import type { SheetOutput } from "../shared/sheet-types";

export interface PersonSource {
  id: number;
  file: File;
}

export interface PersonPhoto extends PersonSource {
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
  needsPerson: number[];
  backgroundErrors: string[];
}

export interface PersonFailure {
  id: number;
  reason: string;
}

export interface PersonProgress {
  name: string;
  current: number;
  total: number;
}
