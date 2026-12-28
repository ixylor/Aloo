export const maxFiles = 20;
export const maxBytes = 50 * 1024 * 1024;
/** Photos up to this size open. Above workPixels they are made smaller first, so a phone has the memory to work on them. */
export const maxPhotoPixels = 64 * 1024 * 1024;
export const workPixels = 32_000_000;
export const imageFormats = ["image/jpeg", "image/webp", "image/png"] as const;
export type ImageFormat = (typeof imageFormats)[number];
export type FormatChoice = ImageFormat | "same";

export interface CompressRequest {
  file: File;
  format: FormatChoice;
  targetBytes: number;
}

export interface CompressedImage {
  blob: Blob;
  width: number;
  height: number;
  seconds: number;
  hitTarget: boolean;
  usesTarget: boolean;
  keptOriginal: boolean;
}

export interface ZipEntry { name: string; blob: Blob }
