import { describe, it, expect, beforeAll } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { createPdfRenderEngine, PdfRenderError, type PdfRenderEngine } from "../../engines/pdfrender/js/pdfrender";
import { createPdfEditEngine, type PdfEditEngine } from "../../engines/pdfedit/js/pdfedit";
import { createPdfEngine, type JpegInfo, type PdfEngine } from "../../engines/pdf/js/pdf";
import { createJpegEngine } from "../../engines/image/js/jpeg";
import { pageLayout } from "../../apps/web/src/lib/pdf-layout";
import { fitsRenderLimit, pageSizeInPixels } from "../../apps/web/src/lib/pdf-render-size";
import { choosePages, imageName, maxImagePages, pagePixels, zipName } from "../../apps/web/src/lib/pdf-to-images";
import { asRenderError } from "../../apps/web/src/lib/pdf-render-client";

const WASM = "engines/pdfrender/build/pdfrender.wasm";
let engine: PdfRenderEngine;
let editor: PdfEditEngine;
let writer: PdfEngine;
let jpeg: Awaited<ReturnType<typeof createJpegEngine>>;

beforeAll(async () => {
  expect(existsSync(WASM), "run `pnpm build:wasm` first").toBe(true);
  engine = await createPdfRenderEngine(readFileSync(WASM));
  editor = await createPdfEditEngine(readFileSync("engines/pdfedit/build/pdfedit.wasm"));
  writer = await createPdfEngine(readFileSync("engines/pdf/build/pdf.wasm"));
  jpeg = await createJpegEngine(readFileSync("engines/image/build/image.wasm"));
});

/** An A4 PDF from Alloo's writer whose pages each show one solid colour, filling the page. */
async function makePdf(colours: [number, number, number][]) {
  const pdf = writer.createDocument();
  for (const [r, g, b] of colours) {
    const width = 210, height = 297;
    const rgba = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < rgba.length; i += 4) rgba.set([r, g, b, 255], i);
    const image = jpeg.encode(rgba, width, height, 95);
    const info = writer.jpegInfo(image) as JpegInfo;
    pdf.addJpeg(new Blob([image]), info, pageLayout(width, height, { size: "a4", turn: "auto", margin: "none" }));
  }
  return new Uint8Array(await pdf.finish().arrayBuffer());
}

function pixelAt(page: { width: number; pixels: Uint8ClampedArray }, x: number, y: number) {
  const at = (y * page.width + x) * 4;
  return Array.from(page.pixels.subarray(at, at + 4));
}

function expectNear(actual: number[], expected: number[], tolerance = 8) {
  expected.forEach((value, index) => expect(Math.abs(actual[index] - value)).toBeLessThanOrEqual(tolerance));
}

function codeOf(run: () => unknown) {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(PdfRenderError);
    return (error as PdfRenderError).code;
  }
  return "no error";
}

describe("PDF page drawer (PDFium, WebAssembly)", () => {
  it("stays within its size budget", () => {
    const bytes = readFileSync(WASM);
    expect(gzipSync(bytes).length).toBeLessThan(2.5 * 1024 * 1024);
  });

  it("draws pages at a chosen DPI with the right size and colours", async () => {
    const pdf = await makePdf([[220, 20, 30], [20, 40, 210]]);
    expect(engine.open(pdf)).toBe(2);
    const size = engine.pageSize(0);
    expect(size.width).toBeCloseTo(595.28, 1);
    expect(size.height).toBeCloseTo(841.89, 1);
    const { width, height } = pageSizeInPixels(size, { dpi: 150 });
    expect([width, height]).toEqual([1240, 1754]);
    const first = engine.render(0, width, height);
    expect(first.pixels.length).toBe(width * height * 4);
    expectNear(pixelAt(first, 620, 877), [220, 20, 30, 255]);
    const second = engine.render(1, 62, 88);
    expectNear(pixelAt(second, 31, 44), [20, 40, 210, 255]);
    engine.close();
  });

  it("turns pages a quarter at a time", async () => {
    const pdf = await makePdf([[0, 0, 0]]);
    engine.open(pdf);
    const turned = engine.render(0, 88, 62, 1);
    expect([turned.width, turned.height]).toEqual([88, 62]);
    expectNear(pixelAt(turned, 44, 31), [0, 0, 0, 255], 12);
    engine.close();
  });

  it("reports damaged files and bad requests without stopping", async () => {
    expect(codeOf(() => engine.open(new TextEncoder().encode("not a pdf at all")))).toBe("damaged");
    expect(codeOf(() => engine.open(new Uint8Array(0)))).toBe("damaged");
    const pdf = await makePdf([[200, 200, 200]]);
    for (let cut = 1; cut < pdf.length; cut += Math.ceil(pdf.length / 40)) {
      try {
        const pages = engine.open(pdf.subarray(0, cut));
        for (let page = 0; page < pages; page++) engine.render(page, 20, 28);
      } catch (error) {
        expect(error).toBeInstanceOf(PdfRenderError);
      }
    }
    engine.open(pdf);
    expect(codeOf(() => engine.render(1, 10, 10))).toBe("argument");
    expect(codeOf(() => engine.render(0, 40000, 10))).toBe("too-large");
    expect(codeOf(() => engine.render(0, 9000, 9000))).toBe("too-large");
    expect(codeOf(() => engine.render(0, 0, 10))).toBe("argument");
    expect(engine.render(0, 10, 14).width).toBe(10);
    engine.close();
  });

  it("opens locked PDFs only with their password, and never echoes it", async () => {
    const password = "Secret-1987 pw";
    const original = await makePdf([[30, 160, 60]]);
    const locked = editor.protect(original, password).bytes;

    let error: unknown;
    try { engine.open(locked); } catch (caught) { error = caught; }
    expect((error as PdfRenderError).code).toBe("password-needed");

    for (const wrong of ["secret-1987 pw", "x".repeat(2000)]) {
      try { engine.open(locked, wrong); } catch (caught) { error = caught; }
      expect((error as PdfRenderError).code).toBe("wrong-password");
      expect(String((error as Error).message)).not.toContain(wrong.slice(0, 8));
      expect(String((error as Error).stack)).not.toContain(wrong.slice(0, 8));
    }

    expect(engine.open(locked, password)).toBe(1);
    const page = engine.render(0, 60, 85);
    expectNear(pixelAt(page, 30, 42), [30, 160, 60, 255]);
    engine.close();
    expect(codeOf(() => engine.pageCount())).toBe("argument");
  });
});

describe("page drawing helpers", () => {
  it("sizes pages by DPI or width", () => {
    expect(pageSizeInPixels({ width: 595.28, height: 841.89 }, { dpi: 72 })).toEqual({ width: 595, height: 842 });
    expect(pageSizeInPixels({ width: 595.28, height: 841.89 }, { dpi: 300 })).toEqual({ width: 2480, height: 3508 });
    expect(pageSizeInPixels({ width: 200, height: 100 }, { width: 1000 })).toEqual({ width: 1000, height: 500 });
    expect(pageSizeInPixels({ width: 0, height: Number.NaN }, { dpi: 72 })).toEqual({ width: 1, height: 1 });
    expect(() => pageSizeInPixels({ width: 10, height: 10 }, { dpi: 0 })).toThrow();
    expect(() => pageSizeInPixels({ width: 10, height: 10 }, { width: -5 })).toThrow();
    expect(fitsRenderLimit(8192, 8192)).toBe(true);
    expect(fitsRenderLimit(8193, 8192)).toBe(false);
    expect(fitsRenderLimit(40000, 1)).toBe(false);
    expect(pagePixels({ width: 14400, height: 14400 }, 300).fits).toBe(false);
  });

  it("chooses pages and names pictures", () => {
    expect(choosePages("", 3)).toEqual({ pages: [1, 2, 3] });
    expect(choosePages("3, 1-2, 2", 5)).toEqual({ pages: [1, 2, 3] });
    expect(choosePages("7", 5)).toHaveProperty("problem");
    expect(choosePages("", maxImagePages + 1)).toHaveProperty("problem");
    expect(imageName("notes.pdf", 7, 120, "png")).toBe("notes-page-007.png");
    expect(imageName("Scan.PDF", 2, 9, "jpeg")).toBe("Scan-page-2.jpg");
    expect(imageName("a.pdf", 1, 1, "webp")).toBe("a-page-1.webp");
    expect(zipName("notes.pdf")).toBe("notes-images.zip");
  });

  it("brings engine error codes back from the worker", () => {
    const fromWorker = Object.assign(new Error("That password doesn't open this PDF."), { name: "PdfRenderError:wrong-password" });
    const error = asRenderError(fromWorker);
    expect(error).toBeInstanceOf(PdfRenderError);
    expect((error as PdfRenderError).code).toBe("wrong-password");
    const other = new Error("x");
    expect(asRenderError(other)).toBe(other);
    expect(asRenderError(Object.assign(new Error("x"), { name: "PdfRenderError:made-up" }))).not.toBeInstanceOf(PdfRenderError);
  });
});
