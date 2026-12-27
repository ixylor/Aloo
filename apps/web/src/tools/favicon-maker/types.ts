export const previewSizes = [16, 32, 48, 180] as const;

export interface FaviconRequest {
  file: File;
  fit: "whole" | "fill";
  shape: "square" | "rounded" | "circle";
  background?: string;
}

export interface FaviconResult {
  small: boolean;
  ico: Blob;
  previews: Blob[];
  webIcons: Blob[];
}
