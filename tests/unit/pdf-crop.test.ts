import { describe, it, expect, beforeAll } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { createPdfEditEngine, PdfEditError, type PdfEditEngine } from "../../engines/pdfedit/js/pdfedit";
import { createPdfRenderEngine, type PdfRenderEngine } from "../../engines/pdfrender/js/pdfrender";
import { boxOf, clampBox, cropBoxes, fromMm, marginsOf, minCropSide, moveBox, noMargins, toMm } from "../../apps/web/src/lib/pdf-crop";

let engine: PdfEditEngine;
let render: PdfRenderEngine;

beforeAll(async () => {
  expect(existsSync("engines/pdfedit/build/pdfedit.wasm"), "run `pnpm build:wasm` first").toBe(true);
  engine = await createPdfEditEngine(readFileSync("engines/pdfedit/build/pdfedit.wasm"));
  render = await createPdfRenderEngine(readFileSync("engines/pdfrender/build/pdfrender.wasm"));
});

/** A PDF of the given page dictionaries; each page draws a 20-point blue square at its origin. */
function pdfOf(pages: string[]) {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${pages.map((_, i) => `${i + 4} 0 R`).join(" ")}] /Count ${pages.length} >>`,
    "<< /Length 24 >>\nstream\n0 0 1 rg 0 0 20 20 re f\nendstream",
    ...pages.map((page) => `<< /Type /Page /Parent 2 0 R ${page} /Contents 3 0 R /Resources << >> >>`),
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

/** The page drawn at one pixel per point: its size and the blue pixels' bounds. */
function blue(bytes: Uint8Array, page = 0) {
  render.open(bytes);
  try {
    const size = render.pageSize(page);
    const width = Math.round(size.width), height = Math.round(size.height);
    const { pixels } = render.render(page, width, height);
    let left = Infinity, top = Infinity, right = -1, bottom = -1;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        if (pixels[i] < 60 && pixels[i + 2] > 200) {
          left = Math.min(left, x); top = Math.min(top, y); right = Math.max(right, x + 1); bottom = Math.max(bottom, y + 1);
        }
      }
    }
    return { width, height, square: right < 0 ? null : { left, top, right, bottom } };
  } finally {
    render.close();
  }
}

describe("Crop PDF: boxes and margins", () => {
  const page = { width: 200, height: 100 };

  it("turns margins into a box and back, and millimetres into points", () => {
    const margins = { top: 10, right: 20, bottom: 30, left: 40 };
    expect(boxOf(margins, page)).toEqual({ x0: 40, y0: 10, x1: 180, y1: 70 });
    expect(marginsOf(boxOf(margins, page), page)).toEqual(margins);
    expect(fromMm(25.4)).toBeCloseTo(72, 6);
    expect(toMm(72)).toBe(25.4);
  });

  it("keeps a drawn box inside the page, in order and not too small; moves it whole", () => {
    expect(clampBox({ x0: 150, y0: 90, x1: -20, y1: 10 }, page)).toEqual({ x0: 0, y0: 10, x1: 150, y1: 90 });
    const tiny = clampBox({ x0: 50, y0: 50, x1: 51, y1: 51 }, page);
    expect(tiny.x1 - tiny.x0).toBe(minCropSide);
    expect(tiny.y1 - tiny.y0).toBe(minCropSide);
    const corner = clampBox({ x0: 199, y0: 99, x1: 200, y1: 100 }, page);
    expect(corner).toEqual({ x0: 200 - minCropSide, y0: 100 - minCropSide, x1: 200, y1: 100 });
    expect(moveBox({ x0: 10, y0: 10, x1: 60, y1: 40 }, 500, -500, page)).toEqual({ x0: 150, y0: 0, x1: 200, y1: 30 });
  });

  it("makes a crop box for each chosen page from the same margins, or says plainly why not", () => {
    const sizes = [page, { width: 400, height: 300 }];
    const margins = { top: 10, right: 20, bottom: 30, left: 40 };
    expect(cropBoxes(sizes, [0, 1], margins)).toEqual({ boxes: [
      { page: 0, left: 40, bottom: 30, right: 180, top: 90 },
      { page: 1, left: 40, bottom: 30, right: 380, top: 290 },
    ] });
    expect(cropBoxes(sizes, [0], noMargins)).toEqual({ problem: expect.stringContaining("Choose what to cut off") });
    expect(cropBoxes(sizes, [0, 1], { ...margins, left: 170 })).toEqual({ problem: "The margins are too big for page 1. Make them smaller." });
    expect(cropBoxes(sizes, [1], { ...margins, left: 170 })).toHaveProperty("boxes");
    expect(cropBoxes(sizes, [0], { ...margins, top: -1 })).toEqual({ problem: "Margins must be 0 mm or more." });
  });
});

describe("Crop PDF (qpdf, WebAssembly)", () => {
  it("hides the edges: the page shows only the box, and the content stays in the file", () => {
    const pdf = pdfOf(["/MediaBox [0 0 200 100]"]);
    const plan = cropBoxes(engine.pageSizes(pdf), [0], { top: 10, right: 50, bottom: 10, left: 10 });
    if (!("boxes" in plan)) throw new Error(plan.problem);
    const { bytes, pages } = engine.crop(pdf, plan.boxes);
    expect(pages).toBe(1);
    const text = Buffer.from(bytes).toString("latin1");
    expect(text).toContain("/CropBox [ 10 10 150 90 ]");
    expect(text).toContain("/TrimBox [ 10 10 150 90 ]");
    expect(engine.pageSizes(bytes)).toEqual([{ width: 140, height: 80 }]);
    // The square (0 to 20 points) now shows only from 0 to 10, at the bottom left.
    expect(blue(bytes)).toEqual({ width: 140, height: 80, square: { left: 0, top: 70, right: 10, bottom: 80 } });
    // Cropping it all away hides the square, but it is still in the file to show again.
    const away = engine.crop(pdf, [{ page: 0, left: 30, bottom: 30, right: 200, top: 100 }]);
    expect(blue(away.bytes).square).toBeNull();
    expect(Buffer.from(away.bytes).toString("latin1")).toContain("/MediaBox [ 0 0 200 100 ]");
  });

  it("crops the page as shown on a page turned 90° with an offset crop box", () => {
    // 400 × 300 media, crop box from (50, 40): shown 200 wide and 300 tall; the square's corner
    // (50, 40) shows at the top left.
    const pdf = pdfOf(["/MediaBox [0 0 400 300] /CropBox [50 40 350 240] /Rotate 90"]);
    const content = "0 0 1 rg 50 40 20 20 re f";
    const shifted = new Uint8Array(Buffer.from(Buffer.from(pdf).toString("latin1")
      .replace("<< /Length 24 >>\nstream\n0 0 1 rg 0 0 20 20 re f", `<< /Length ${content.length + 1} >>\nstream\n${content}`), "latin1"));
    const sizes = engine.pageSizes(shifted);
    expect(sizes).toEqual([{ width: 200, height: 300 }]);
    expect(blue(shifted).square).toEqual({ left: 0, top: 0, right: 20, bottom: 20 });
    const plan = cropBoxes(sizes, [0], { top: 10, right: 100, bottom: 150, left: 5 });
    if (!("boxes" in plan)) throw new Error(plan.problem);
    const { bytes } = engine.crop(shifted, plan.boxes);
    expect(engine.pageSizes(bytes)).toEqual([{ width: 95, height: 140 }]);
    expect(Buffer.from(bytes).toString("latin1")).toContain("/Rotate 90");
    expect(blue(bytes)).toEqual({ width: 95, height: 140, square: { left: 0, top: 0, right: 15, bottom: 10 } });
  });

  it("crops one page only and leaves the others as they are", () => {
    const pdf = pdfOf(["/MediaBox [0 0 200 100]", "/MediaBox [0 0 200 100]"]);
    const { bytes } = engine.crop(pdf, [{ page: 1, left: 0, bottom: 0, right: 100, top: 50 }]);
    expect(engine.pageSizes(bytes)).toEqual([{ width: 200, height: 100 }, { width: 100, height: 50 }]);
  });

  it("says plainly when a PDF has a password or the box does not fit", () => {
    const pdf = pdfOf(["/MediaBox [0 0 200 100]"]);
    expect(() => engine.crop(engine.protect(pdf, "pw").bytes, [{ page: 0, left: 0, bottom: 0, right: 50, top: 50 }]))
      .toThrow("This PDF has a password. Unlock it first.");
    expect(() => engine.crop(pdf, [{ page: 0, left: 0, bottom: 0, right: 1, top: 50 }])).toThrow(PdfEditError);
    expect(() => engine.crop(pdf, [])).toThrow(PdfEditError);
  });
});
