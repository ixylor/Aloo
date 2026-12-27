import { checkFormDimensions, formSizeLimits, type PhotoSettings } from "../../lib/form-limits";
import { formPresets } from "../../lib/form-presets";
import type { InkOptions } from "../../lib/ink";

export const signaturePresets = formPresets.filter(({ kind }) => kind === "signature");
export const ownSizes = {
  signature: { width: 400, height: 160 },
  thumb: { width: 240, height: 240 },
};

export interface CleanerRequest extends PhotoSettings, InkOptions {
  turns: number;
  cut: boolean;
}

export interface CleanerResult {
  jpg: Blob;
  png: Blob;
}

export function cleanerLimits(settings: PhotoSettings) {
  checkFormDimensions(settings);
  return formSizeLimits(settings);
}
