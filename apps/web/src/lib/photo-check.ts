import { formByteRange, type FormPreset } from "./form-presets";

export interface PhotoDetails {
  type: string;
  width: number;
  height: number;
  bytes: number;
}

export type PhotoRule = Pick<FormPreset, "widthPx" | "heightPx" | "minKB" | "maxKB">;

export function checkPhoto(photo: PhotoDetails, rule: PhotoRule) {
  const { minBytes, maxBytes } = formByteRange(rule.minKB, rule.maxKB);
  const type = photo.type === "jpeg" ? "JPG" : photo.type.toUpperCase();
  const limit = rule.minKB ? `${rule.minKB}–${rule.maxKB} KB` : `up to ${rule.maxKB} KB`;
  return [
    { id: "type", ok: photo.type === "jpeg", text: `This file is ${type}. The rules ask for JPG.` },
    { id: "size", ok: photo.width === rule.widthPx && photo.height === rule.heightPx,
      text: `This photo is ${photo.width} × ${photo.height} px. The rules ask for ${rule.widthPx} × ${rule.heightPx} px.` },
    { id: "weight", ok: photo.bytes >= minBytes && photo.bytes <= maxBytes,
      text: `This file is ${photo.bytes / 1000} KB. The rules ask for ${limit}.` },
  ];
}
