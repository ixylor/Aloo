import { describe, it, expect, beforeAll } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { createOcrEngine, OcrError, type OcrEngine } from "../../engines/ocr/js/ocr";
import { createPdfRenderEngine, type PdfRenderEngine } from "../../engines/pdfrender/js/pdfrender";
import { createPdfEditEngine, type PdfEditEngine } from "../../engines/pdfedit/js/pdfedit";
import ocrManifest from "../../apps/web/src/generated/ocr-manifest.json";
import { textLayerContent, toGray } from "../../apps/web/src/lib/ocr";

const WASM = "engines/ocr/build/ocr.wasm";
const model = (name: "eng" | "hin") =>
  readFileSync(`build/models/${name}-${ocrManifest.languages[name].sha256.slice(0, 16)}.traineddata`);

let ocr: OcrEngine;
let render: PdfRenderEngine;
let editor: PdfEditEngine;
let eng: Uint8Array, hin: Uint8Array;

beforeAll(async () => {
  expect(existsSync(WASM), "run `pnpm build:wasm` first").toBe(true);
  ocr = await createOcrEngine(readFileSync(WASM));
  render = await createPdfRenderEngine(readFileSync("engines/pdfrender/build/pdfrender.wasm"));
  editor = await createPdfEditEngine(readFileSync("engines/pdfedit/build/pdfedit.wasm"));
  eng = model("eng");
  hin = model("hin");
});

/** A one-page PDF (A4, or `turn`ed with /Rotate) of Helvetica text, written by hand. */
function textPdf(lines: string[], rotate = 0, size = 16) {
  // Turned pages get their text turned the other way, so it shows upright.
  const content = (rotate === 90 ? "0 1 -1 0 595 0 cm BT /F1 16 Tf 72 520 Td 24 TL\n" : `BT /F1 ${size} Tf 72 760 Td ${Math.round(size * 1.4)} TL\n`) + lines.map((line, i) => `${i ? "T* " : ""}(${line}) Tj`).join("\n") + "\nET";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Rotate ${rotate} /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
  ];
  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((object, i) => {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(pdf);
}

const lines = ["Invoice for March", "The quick brown fox jumps over the lazy dog.", "Order number 482915 was sent on Monday."];

/** Draws page 0 at `dpi` as gray pixels. */
function picture(pdf: Uint8Array, dpi: number) {
  render.open(pdf);
  const size = render.pageSize(0);
  const page = render.render(0, Math.round(size.width / 72 * dpi), Math.round(size.height / 72 * dpi), 0);
  const drawn = { width: page.width, height: page.height, channels: 1 as const, data: toGray(page.pixels, page.width, page.height), rgba: page.pixels.slice() };
  render.close();
  return drawn;
}

function code(run: () => unknown) {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(OcrError);
    return (error as OcrError).code;
  }
  return "no error";
}

describe("text reader (Tesseract, WebAssembly)", () => {
  it("is small enough to load on demand", () => {
    const raw = readFileSync(WASM);
    const packed = gzipSync(raw, { level: 9 }).length;
    console.log(`ocr.wasm: ${(raw.length / 1024).toFixed(0)} KiB raw, ${(packed / 1024).toFixed(0)} KiB gzipped`);
    expect(packed).toBeLessThan(1024 * 1024);
  });

  it("refuses bad set-up and pictures without crashing", () => {
    const fresh = () => ({ width: 4, height: 4, channels: 1 as const, data: new Uint8Array(16).fill(255) });
    expect(code(() => ocr.recognize(fresh()))).toBe("not-ready");
    expect(code(() => ocr.init("eng+", { eng }))).toBe("argument");
    expect(code(() => ocr.init("eng+hin", { eng }))).toBe("bad-model");
    expect(code(() => ocr.init("eng", { eng: new Uint8Array(100).fill(7) }))).toBe("bad-model");
    expect(code(() => ocr.init("eng", { eng: eng.subarray(0, eng.length / 3) }))).toMatch(/bad-model|failed/);
    ocr.init("eng", { eng });
    expect(code(() => ocr.recognize({ ...fresh(), width: 0 }))).toBe("argument");
    expect(code(() => ocr.recognize({ ...fresh(), data: new Uint8Array(3) }))).toBe("argument");
    expect(code(() => ocr.recognize({ width: 9000, height: 9000, channels: 1, data: new Uint8Array(1) }))).toBe("argument");
    expect(code(() => ocr.recognize(fresh(), { dpi: 10 }))).toBe("argument");
    expect(ocr.recognize(fresh()).words).toEqual([]);
  });

  it("reads English text from an A4 page drawn at 300 DPI", () => {
    const page = picture(textPdf(lines), 300);
    ocr.init("eng", { eng });
    const started = performance.now();
    const result = ocr.recognize(page, { dpi: 300 });
    const seconds = (performance.now() - started) / 1000;
    console.log(`ocr: A4 at 300 DPI (${page.width}x${page.height}) read in ${seconds.toFixed(2)} s (WebAssembly in Node)`);
    const words = result.words.map((word) => word.text);
    for (const word of ["Invoice", "March", "quick", "brown", "lazy", "482915", "Monday."]) expect(words).toContain(word);
    expect(result.text).toContain("The quick brown fox jumps over the lazy dog.");
    expect(new Set(result.words.map((word) => word.line))).toEqual(new Set([0, 1, 2]));
    const first = result.words[0]!;
    expect(first.text).toBe("Invoice");
    // 72 pt from the left at 300 DPI is 300 pixels; 16 pt capitals are about 48 pixels tall.
    expect(first.left).toBeGreaterThan(280);
    expect(first.left).toBeLessThan(320);
    expect(first.bottom - first.top).toBeGreaterThan(30);
    expect(first.confidence).toBeGreaterThan(80);
    expect(first.baseline.y1).toBeGreaterThan(first.top);
    // RGBA pixels read the same.
    const again = ocr.recognize({ ...page, channels: 4, data: page.rgba }, { dpi: 300, layout: "block" });
    expect(again.words.map((word) => word.text)).toContain("482915");
    expect(ocr.hocr(page)).toContain("ocrx_word");
  });

  it("reads a full A4 page of small text", () => {
    const sentence = "Please send the signed form and two photos to the office before Friday";
    const page = picture(textPdf(Array.from({ length: 48 }, (_, i) => `${i + 1}. ${sentence}`), 0, 10), 300);
    ocr.init("eng", { eng });
    const started = performance.now();
    const { words } = ocr.recognize(page, { dpi: 300 });
    const seconds = (performance.now() - started) / 1000;
    console.log(`ocr: full A4 page (48 lines of 10 pt text, ${words.length} words) at 300 DPI read in ${seconds.toFixed(2)} s`);
    const right = words.filter((word) => sentence.split(" ").includes(word.text)).length;
    expect(right).toBeGreaterThan(48 * 12 * 0.95);
  });

  it("loads Hindi alone and with English", () => {
    const page = picture(textPdf(lines), 150);
    ocr.init("hin", { hin });
    expect(Array.isArray(ocr.recognize(page, { dpi: 150 }).words)).toBe(true);
    ocr.init("eng+hin", { eng, hin });
    const words = ocr.recognize(page, { dpi: 150 }).words.map((word) => word.text);
    expect(words).toContain("quick");
  });

  it("makes a scanned PDF searchable: the text layer is found by the PDF text reader", () => {
    for (const rotate of [0, 90]) {
      const pdf = textPdf(lines, rotate);
      const page = picture(pdf, 200);
      ocr.init("eng", { eng });
      const { words } = ocr.recognize(page, { dpi: 200 });
      const content = textLayerContent(words, page.width, page.height);
      const out = editor.textLayer(pdf, [{ page: 0, width: page.width, height: page.height, content }]);
      expect(out.pages).toBe(1);
      render.open(out.bytes);
      const text = render.pageText(0);
      render.close();
      const joined = text.map((line) => line.text).join("\n");
      // The page's own Helvetica text plus the invisible layer over it.
      expect(joined.match(/quick brown fox/g)?.length, joined).toBe(2);
      expect(joined).toContain("482915");
    }
  });
});
