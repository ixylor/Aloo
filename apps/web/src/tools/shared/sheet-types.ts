import type { Size } from "../../lib/print-sheet";

export interface SheetOutput {
  paper: Size;
  sheets: Blob[];
}

export interface SheetExport extends SheetOutput {
  format: "pdf" | "zip";
  filename: string;
}
