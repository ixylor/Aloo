export interface FormPreset {
  id: string;
  name: string;
  kind: "photo" | "signature";
  widthPx: number;
  heightPx: number;
  minKB: number;
  maxKB: number;
  format: "jpg";
  note: "Check the official notice; sizes change.";
}

export function formByteRange(minKB: number, maxKB: number) {
  return { minBytes: Math.ceil(minKB * 1024), maxBytes: Math.floor(maxKB * 1000) };
}

type PresetDimensions = [
  id: string, name: string, kind: FormPreset["kind"],
  widthPx: number, heightPx: number, minKB: number, maxKB: number,
];

const dimensions: PresetDimensions[] = [
  ["passport-photo", "Passport-size photo (35 × 45 mm)", "photo", 413, 531, 0, 300],
  ["ssc-signature", "SSC signature", "signature", 709, 236, 10, 20],
  ["upsc-photo", "UPSC photo", "photo", 350, 450, 20, 300],
  ["upsc-signature", "UPSC signature", "signature", 700, 350, 20, 300],
  ["ibps-photo", "IBPS photo", "photo", 200, 230, 20, 50],
  ["ibps-signature", "IBPS signature", "signature", 140, 60, 10, 20],
  ["pan-photo", "PAN card photo (UTIITSL)", "photo", 213, 213, 0, 29],
  ["pan-signature", "PAN card signature (UTIITSL)", "signature", 400, 200, 0, 59],
  ["generic-photo", "Standard form photo", "photo", 350, 450, 20, 50],
  ["generic-signature", "Standard form signature", "signature", 300, 100, 10, 30],
];

export const formPresets: FormPreset[] = dimensions.map(
  ([id, name, kind, widthPx, heightPx, minKB, maxKB]) => ({
    id, name, kind, widthPx, heightPx, minKB, maxKB,
    format: "jpg",
    note: "Check the official notice; sizes change.",
  }),
);
