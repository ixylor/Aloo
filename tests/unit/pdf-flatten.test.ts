import { describe, it, expect, beforeAll } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { createPdfEditEngine, PdfEditError, pdfEditStatus, type PdfEditEngine } from "../../engines/pdfedit/js/pdfedit";
import { createPdfRenderEngine, type PdfRenderEngine } from "../../engines/pdfrender/js/pdfrender";

let engine: PdfEditEngine;
let render: PdfRenderEngine;

beforeAll(async () => {
  expect(existsSync("engines/pdfedit/build/pdfedit.wasm"), "run `pnpm build:wasm` first").toBe(true);
  engine = await createPdfEditEngine(readFileSync("engines/pdfedit/build/pdfedit.wasm"));
  render = await createPdfRenderEngine(readFileSync("engines/pdfrender/build/pdfrender.wasm"));
});

/** A one-page PDF with a text field; `value` fills it (with no drawn appearance, as many form fillers leave it). */
function formPdf(value: string | null) {
  const filled = value === null ? "" : ` /V (${value})`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [4 0 R] /DA (/Helv 0 Tf 0 g) /DR << /Font << /Helv 5 0 R >> >> >> >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Annots [4 0 R] /Resources << >> >>",
    `<< /Type /Annot /Subtype /Widget /FT /Tx /T (name)${filled} /Rect [20 80 280 120] /P 3 0 R /F 4 /DA (/Helv 24 Tf 0 g) >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
  ];
  let body = "%PDF-1.7\n";
  const offsets = objects.map((object, index) => {
    const offset = body.length;
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(body, "latin1"));
}

const latin = (bytes: Uint8Array) => Buffer.from(bytes).toString("latin1");

/** Dark pixels on the page, drawn 300 × 200. */
function inked(bytes: Uint8Array) {
  render.open(bytes);
  try {
    const { pixels } = render.render(0, 300, 200);
    let dark = 0;
    for (let i = 0; i < pixels.length; i += 4) if (pixels[i] < 128) dark++;
    return dark;
  } finally {
    render.close();
  }
}

describe("Flatten PDF (qpdf, WebAssembly)", () => {
  it("draws a filled text field into the page and removes the form", () => {
    const filled = formPdf("Asha Kumari");
    const { bytes, pages, flattened } = engine.flatten(filled);
    expect(pages).toBe(1);
    expect(flattened).toBe(1);
    const text = latin(bytes);
    expect(text).not.toContain("/AcroForm");
    expect(text).not.toContain("/Widget");
    expect(text).not.toContain("/Annots");
    // The answer is now drawn on the page itself; before, the page drew nothing.
    expect(inked(formPdf(null))).toBe(0);
    expect(inked(bytes)).toBeGreaterThan(50);
    // The flattened copy flattens to the same again, with nothing left to do.
    expect(engine.flatten(bytes).flattened).toBe(0);
  });

  it("an empty field is flattened too; a PDF with no form or comments has nothing to flatten", () => {
    const { pages, flattened } = engine.flatten(formPdf(null).slice());
    expect(pages).toBe(1);
    expect(flattened).toBe(1);
    const plain = latin(formPdf(null)).replace(" /Annots [4 0 R]", "").replace(/ \/AcroForm << .*? >> >> >>/, "");
    const result = engine.flatten(new Uint8Array(Buffer.from(plain, "latin1")));
    expect(result.flattened).toBe(0);
  });

  it("says plainly when a PDF has a password or is damaged", () => {
    const locked = engine.protect(formPdf("x"), "pw").bytes;
    expect(() => engine.flatten(locked)).toThrow(PdfEditError);
    try {
      engine.flatten(locked);
    } catch (error) {
      expect((error as PdfEditError).status).toBe(pdfEditStatus.encrypted);
    }
    expect(() => engine.flatten(new TextEncoder().encode("not a pdf"))).toThrow(/could not be read as a PDF/);
  });
});
