import { describe, it, expect, beforeAll } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { createPdfEditEngine, PdfEditError, type PdfEditEngine } from "../../engines/pdfedit/js/pdfedit";
import { createJpegEngine } from "../../engines/image/js/jpeg";
import { pictureFile, planPictures } from "../../apps/web/src/lib/pdf-pictures";
import { decodePng } from "./png-reader";

let engine: PdfEditEngine;
let jpegBytes: Uint8Array;

beforeAll(async () => {
  expect(existsSync("engines/pdfedit/build/pdfedit.wasm"), "run `pnpm build:wasm` first").toBe(true);
  engine = await createPdfEditEngine(readFileSync("engines/pdfedit/build/pdfedit.wasm"));
  const jpeg = await createJpegEngine(readFileSync("engines/image/build/image.wasm"));
  const rgba = new Uint8ClampedArray(40 * 30 * 4).map((_, i) => (i % 4 === 3 ? 255 : (i * 5) & 255));
  jpegBytes = jpeg.encode(rgba, 40, 30, 80);
});

const hex = (bytes: number[]) => bytes.map((b) => b.toString(16).padStart(2, "0")).join("") + ">";
const image = (dict: string, data: string | Uint8Array) => {
  const bytes = typeof data === "string" ? Buffer.from(data, "latin1") : Buffer.from(data);
  return Buffer.concat([Buffer.from(`<< /Type /XObject /Subtype /Image ${dict} /Length ${bytes.length} >>\nstream\n`, "latin1"),
    bytes, Buffer.from("\nendstream", "latin1")]);
};

/** Pixels of a 20 × 20 RGB gradient, and its mask (left half clear, right half solid). */
const rgb = Array.from({ length: 20 * 20 * 3 }, (_, i) => (i * 3) & 255);
const mask = Array.from({ length: 20 * 20 }, (_, i) => (i % 20 < 10 ? 0 : 255));

/** A PDF whose two pages show: a JPEG, an RGB picture with a soft mask, a 4 × 4 dot, and a CMYK picture. */
function picturesPdf() {
  const objects: Buffer[] = [
    Buffer.from("<< /Type /Catalog /Pages 2 0 R >>"),
    Buffer.from("<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>"),
    Buffer.from("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << /XObject << /Im1 5 0 R /Im2 6 0 R >> >> >>"),
    Buffer.from("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << /XObject << /Im1 5 0 R /Im3 8 0 R /Im4 9 0 R >> >> >>"),
    image("/Width 40 /Height 30 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode", jpegBytes),
    image("/Width 20 /Height 20 /ColorSpace /DeviceRGB /BitsPerComponent 8 /SMask 7 0 R /Filter /ASCIIHexDecode", hex(rgb)),
    image("/Width 20 /Height 20 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /ASCIIHexDecode", hex(mask)),
    image("/Width 4 /Height 4 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /ASCIIHexDecode", hex(new Array(16).fill(0))),
    image("/Width 20 /Height 20 /ColorSpace /DeviceCMYK /BitsPerComponent 8 /Filter /ASCIIHexDecode", hex(new Array(1600).fill(9))),
  ];
  const parts: Buffer[] = [Buffer.from("%PDF-1.7\n")];
  let length = parts[0].length;
  const offsets = objects.map((object, index) => {
    const offset = length;
    const part = Buffer.concat([Buffer.from(`${index + 1} 0 obj\n`), object, Buffer.from("\nendobj\n")]);
    parts.push(part);
    length += part.length;
    return offset;
  });
  parts.push(Buffer.from(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}` +
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${length}\n%%EOF\n`));
  return new Uint8Array(Buffer.concat(parts));
}

describe("Save pictures from a PDF (qpdf, WebAssembly)", () => {
  it("lists every picture once, with the page it is first on and why some can't be read", () => {
    const pictures = engine.picturesOpen(picturesPdf());
    try {
      expect(pictures.map(({ kind, width, height, page, skipped, hasMask }) => ({ kind, width, height, page, skipped, hasMask }))).toEqual([
        { kind: "jpeg", width: 40, height: 30, page: 1, skipped: null, hasMask: false },
        { kind: "pixels", width: 20, height: 20, page: 1, skipped: null, hasMask: true },
        { kind: "pixels", width: 4, height: 4, page: 2, skipped: null, hasMask: false },
        { kind: null, width: 20, height: 20, page: 2, skipped: "cmyk", hasMask: false },
      ]);
    } finally {
      engine.picturesClose();
    }
  });

  it("saves a JPEG byte for byte and other pictures as PNG with their transparency", async () => {
    const pictures = engine.picturesOpen(picturesPdf());
    try {
      const plan = planPictures(pictures, false);
      expect(plan.tiny).toBe(1);
      expect(plan.skipped).toHaveLength(1);
      const [jpeg, masked] = await Promise.all(plan.save.map((picture) => pictureFile(engine, picture)));
      expect(jpeg.type).toBe("image/jpeg");
      expect(new Uint8Array(await jpeg.arrayBuffer())).toEqual(jpegBytes);
      expect(masked.type).toBe("image/png");
      const png = decodePng(new Uint8Array(await masked.arrayBuffer()));
      expect(png).toMatchObject({ width: 20, height: 20, channels: 4 });
      for (let i = 0; i < 400; i++) {
        expect([...png.pixels.subarray(i * 4, i * 4 + 4)]).toEqual([...rgb.slice(i * 3, i * 3 + 3), mask[i]]);
      }
    } finally {
      engine.picturesClose();
    }
  });

  it("says plainly when a PDF is damaged or has a password", () => {
    expect(() => engine.picturesOpen(new TextEncoder().encode("not a pdf"))).toThrow(PdfEditError);
    const locked = engine.protect(picturesPdf(), "pw").bytes;
    expect(() => engine.picturesOpen(locked)).toThrow(/has a password/);
  });
});
