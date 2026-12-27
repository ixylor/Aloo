import type { ScanLook } from "../../lib/scan";
import type { Corners } from "../../lib/warp";

export const maxScanPages = 50;

export interface ScanInput {
  id: number;
  file: File;
}

export interface ScanPage extends ScanInput {
  turns: number;
  corners: Corners;
}

export interface OpenedScan {
  width: number;
  height: number;
  original: Blob;
  preview: Blob;
  corners: Corners | null;
}

export interface ScanRequest {
  pages: ScanPage[];
  look: ScanLook;
  size: "a4" | "fit";
  limit?: number;
}
