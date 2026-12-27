import { describe, it, expect, beforeAll } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { createPdfEditEngine, PdfEditError, pdfEditStatus, stampBytes, type PdfEditEngine, type StampPicture } from "../../engines/pdfedit/js/pdfedit";
import { createPdfRenderEngine, type PdfRenderEngine } from "../../engines/pdfrender/js/pdfrender";
import { checkText, watermarkContent, watermarkStamp, type WatermarkOptions } from "../../apps/web/src/lib/pdf-watermark";
import { choosePages, isPlainText, num, pdfString, rgb, textWidth } from "../../apps/web/src/lib/pdf-stamp";

let engine: PdfEditEngine;
let render: PdfRenderEngine;

beforeAll(async () => {
  expect(existsSync("engines/pdfedit/build/pdfedit.wasm"), "run `pnpm build:wasm` first").toBe(true);
  engine = await createPdfEditEngine(readFileSync("engines/pdfedit/build/pdfedit.wasm"));
  render = await createPdfRenderEngine(readFileSync("engines/pdfrender/build/pdfrender.wasm"));
});

/** A PDF of the given page dictionaries (without /Type and /Parent); each page draws a small blue square at its origin. */
function pdfOf(pages: string[]) {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${pages.map((_, i) => `${i + 4} 0 R`).join(" ")}] /Count ${pages.length} >>`,
    "<< /Length 22 >>\nstream\n0 0 1 rg 0 0 9 9 re f\nendstream",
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

const latin = (bytes: Uint8Array) => Buffer.from(bytes).toString("latin1");

/** Draws a page at one pixel per point and returns a reader for the colour at a point from the top left. */
function drawn(bytes: Uint8Array, page = 0) {
  render.open(bytes);
  try {
    const size = render.pageSize(page);
    const width = Math.round(size.width), height = Math.round(size.height);
    const { pixels } = render.render(page, width, height);
    return {
      width, height,
      at(x: number, y: number) {
        const i = (Math.floor(y) * width + Math.floor(x)) * 4;
        return [pixels[i], pixels[i + 1], pixels[i + 2]];
      },
      /** Pixels in a box that are not white. */
      inked(x0: number, y0: number, x1: number, y1: number) {
        let count = 0;
        for (let y = Math.floor(y0); y < y1; y++) {
          for (let x = Math.floor(x0); x < x1; x++) {
            const i = (y * width + x) * 4;
            if (pixels[i] < 200 || pixels[i + 1] < 200 || pixels[i + 2] < 200) count++;
          }
        }
        return count;
      },
    };
  } finally {
    render.close();
  }
}

const solid = (width: number, height: number, rgba: [number, number, number, number]): StampPicture => {
  const pixels = new Uint8Array(width * height * 4);
  for (let i = 0; i < pixels.length; i += 4) pixels.set(rgba, i);
  return { kind: "rgba", width, height, pixels };
};

const middle: WatermarkOptions = { spot: "middle", tiled: false, angle: 0, opacity: 1 };

describe("PDF marks: shared text helpers", () => {
  it("measures Helvetica, escapes strings and formats numbers and colours", () => {
    expect(textWidth("A", 1000)).toBe(667);
    expect(textWidth("Page 1 of 9", 10)).toBeCloseTo((667 + 556 * 3 + 278 + 556 + 278 + 556 + 278 + 278 + 556) / 100, 5);
    expect(pdfString("a (b) \\c")).toBe("(a \\(b\\) \\\\c)");
    expect(num(1.23456)).toBe("1.235");
    expect(num(-0.0001)).toBe("0");
    expect(num(12)).toBe("12");
    expect(rgb("#ff8000")).toBe("1 0.502 0");
    expect(() => rgb("red")).toThrow();
    expect(isPlainText("Draft (copy) #2")).toBe(true);
    expect(isPlainText("गोपनीय")).toBe(false);
    expect(isPlainText("Café")).toBe(false);
  });

  it("chooses pages: all when empty, ranges counted from 0 in order and each once, plain problems", () => {
    expect(choosePages("", 3)).toEqual({ pages: [0, 1, 2] });
    expect(choosePages(" 3, 1-2, 2 ", 5)).toEqual({ pages: [0, 1, 2] });
    expect(choosePages("4-", 5)).toEqual({ pages: [3, 4] });
    expect(choosePages("9", 5)).toEqual({ problem: expect.stringContaining("past the end") });
    expect(choosePages("x", 5)).toEqual({ problem: expect.any(String) });
  });
});

describe("Add watermark to PDF: layout", () => {
  it("checks the text and says when it must be drawn as a picture", () => {
    expect(checkText("  ")).toEqual({ problem: "Type the watermark text." });
    expect(checkText(" Draft ")).toEqual({ text: "Draft", plain: true });
    expect(checkText("गोपनीय")).toEqual({ text: "गोपनीय", plain: false });
    expect(checkText("x".repeat(101))).toHaveProperty("problem");
  });

  it("centres a straight text mark, and turns a slanted one anticlockwise", () => {
    const page = { width: 600, height: 800 };
    const content = watermarkContent(page, { kind: "text", text: "DRAFT", size: 50, colour: "#000000" }, middle);
    expect(content).toContain("/AllooA0 gs");
    expect(content).toContain("q 1 0 0 1 300 400 cm BT /AllooF 50 Tf 0 0 0 rg");
    expect(content).toContain("(DRAFT) Tj ET Q");
    const slanted = watermarkContent(page, { kind: "text", text: "DRAFT", size: 50, colour: "#000000" }, { ...middle, angle: 45 });
    expect(slanted).toContain("q 0.707 0.707 -0.707 0.707 300 400 cm");
  });

  it("places a mark in a corner inside the page, shrinks one that is too big, and tiles", () => {
    const page = { width: 600, height: 800 };
    const corner = watermarkContent(page, { kind: "text", text: "TOP", size: 20, colour: "#000000" }, { ...middle, spot: "top-left" });
    const position = /q 1 0 0 1 (\S+) (\S+) cm/.exec(corner)!;
    expect(Number(position[1])).toBeLessThan(100);
    expect(Number(position[2])).toBeGreaterThan(700);
    const huge = watermarkContent(page, { kind: "text", text: "A VERY LONG WATERMARK", size: 200, colour: "#000000" }, middle);
    const fitted = Number(/\/AllooF (\S+) Tf/.exec(huge)![1]);
    expect(fitted).toBeLessThan(200);
    expect(textWidth("A VERY LONG WATERMARK", fitted)).toBeLessThanOrEqual(600);
    const tiles = watermarkContent(page, { kind: "text", text: "COPY", size: 30, colour: "#000000" }, { ...middle, tiled: true, angle: 45 });
    expect(tiles.match(/Tj ET Q/g)!.length).toBeGreaterThan(10);
  });

  it("sizes a picture by its share of each page's width, keeping its shape", () => {
    const picture = solid(4, 2, [255, 0, 0, 255]);
    const content = watermarkContent({ width: 500, height: 500 }, { kind: "picture", picture, width: { share: 0.4 } }, middle);
    expect(content).toContain("200 0 0 100 -100 -50 cm /AllooP0 Do");
  });

  it("refuses options out of range and non-English text in the built-in font", () => {
    const sizes = [{ width: 100, height: 100 }];
    const text = { kind: "text", text: "X", size: 20, colour: "#000000" } as const;
    expect(() => watermarkStamp(sizes, [0], text, { ...middle, opacity: 2 })).toThrow();
    expect(() => watermarkStamp(sizes, [0], text, { ...middle, angle: 120 })).toThrow();
    expect(() => watermarkStamp(sizes, [0], { ...text, size: 2 }, middle)).toThrow();
    expect(() => watermarkStamp(sizes, [0], { ...text, text: "गोपनीय" }, middle)).toThrow();
  });
});

describe("Add watermark to PDF (qpdf, WebAssembly)", () => {
  it("reads page sizes as shown: crop box and rotation", () => {
    const pdf = pdfOf(["/MediaBox [0 0 200 100]", "/MediaBox [0 0 200 100] /CropBox [10 20 110 70] /Rotate 90"]);
    expect(engine.pageSizes(pdf)).toEqual([{ width: 200, height: 100 }, { width: 50, height: 100 }]);
  });

  it("draws text over the page in a new stream and keeps the page's own content", () => {
    const pdf = pdfOf(["/MediaBox [0 0 300 200]"]);
    const sizes = engine.pageSizes(pdf);
    const stamp = watermarkStamp(sizes, [0], { kind: "text", text: "HHHH", size: 60, colour: "#000000" }, middle);
    const { bytes, pages } = engine.stamp(pdf, stamp);
    expect(pages).toBe(1);
    const text = latin(bytes);
    expect(text).toContain("/AllooStamp1");
    expect(text).toContain("/Subtype /Form");
    expect(text).toContain("/BaseFont /Helvetica");
    const page = drawn(bytes);
    // The letters are in the middle of the page; the corners stay white.
    expect(page.inked(100, 80, 200, 120)).toBeGreaterThan(500);
    expect(page.inked(250, 0, 300, 40)).toBe(0);
    // The page's own blue square is still there, at the bottom left.
    expect(page.at(4, 196)).toEqual([0, 0, 255]);
  });

  it("puts a picture where the page shows it, on a page turned 90° with an offset crop box", () => {
    const pdf = pdfOf(["/MediaBox [0 0 400 300] /CropBox [50 40 350 240] /Rotate 90"]);
    const sizes = engine.pageSizes(pdf);
    expect(sizes).toEqual([{ width: 200, height: 300 }]);
    const red = solid(10, 10, [255, 0, 0, 255]);
    const stamp = watermarkStamp(sizes, [0], { kind: "picture", picture: red, width: { share: 0.2 } }, { ...middle, spot: "top-left" });
    const { bytes } = engine.stamp(pdf, stamp);
    const page = drawn(bytes);
    expect([page.width, page.height]).toEqual([200, 300]);
    // A red square (40 points) near the top left corner as shown, nowhere else.
    const [r, g, b] = page.at(25, 25);
    expect(r).toBeGreaterThan(200);
    expect(g).toBeLessThan(60);
    expect(b).toBeLessThan(60);
    expect(page.inked(120, 200, 200, 300)).toBe(0);
    expect(page.inked(120, 0, 200, 60)).toBe(0);
  });

  it("is see-through at the chosen strength and lets a picture's clear parts show the page", () => {
    const pdf = pdfOf(["/MediaBox [0 0 100 100]"]);
    const sizes = engine.pageSizes(pdf);
    const black = solid(10, 10, [0, 0, 0, 255]);
    const half = engine.stamp(pdf, watermarkStamp(sizes, [0], { kind: "picture", picture: black, width: { share: 0.5 } }, { ...middle, opacity: 0.5 }));
    const [grey] = drawn(half.bytes).at(50, 50);
    expect(grey).toBeGreaterThan(100);
    expect(grey).toBeLessThan(160);
    expect(latin(half.bytes)).not.toContain("/SMask");
    // Left half solid black, right half clear.
    const pixels = new Uint8Array(10 * 10 * 4);
    for (let i = 0; i < 100; i++) pixels.set([0, 0, 0, i % 10 < 5 ? 255 : 0], i * 4);
    const masked = engine.stamp(pdf, watermarkStamp(sizes, [0], { kind: "picture", picture: { kind: "rgba", width: 10, height: 10, pixels }, width: { share: 0.5 } }, middle));
    expect(latin(masked.bytes)).toContain("/SMask");
    const page = drawn(masked.bytes);
    expect(page.at(32, 50)[0]).toBeLessThan(40);
    expect(page.at(68, 50)[0]).toBeGreaterThan(230);
  });

  it("marks only the chosen pages and stores the picture once", () => {
    const pdf = pdfOf(["/MediaBox [0 0 100 100]", "/MediaBox [0 0 100 100]", "/MediaBox [0 0 100 100]"]);
    const sizes = engine.pageSizes(pdf);
    const pages = (choosePages("1, 3", 3) as { pages: number[] }).pages;
    const red = solid(50, 50, [255, 0, 0, 255]);
    const { bytes, pages: total } = engine.stamp(pdf, watermarkStamp(sizes, pages, { kind: "picture", picture: red, width: { share: 0.5 } }, middle));
    expect(total).toBe(3);
    expect(latin(bytes).match(/\/Subtype \/Image/g)!.length).toBe(1);
    expect(drawn(bytes, 0).at(50, 50)[1]).toBeLessThan(60);
    expect(drawn(bytes, 1).at(50, 50)).toEqual([255, 255, 255]);
    expect(drawn(bytes, 2).at(50, 50)[1]).toBeLessThan(60);
  });

  it("says plainly when a PDF has a password or the marks are not valid", () => {
    const pdf = pdfOf(["/MediaBox [0 0 100 100]"]);
    const locked = engine.protect(pdf, "pw").bytes;
    expect(() => engine.pageSizes(locked)).toThrow("This PDF has a password. Unlock it first.");
    expect(() => engine.stamp(locked, { pages: [] })).toThrow(PdfEditError);
    try {
      engine.stamp(pdf, { pages: [{ page: 5, content: "q Q" }] });
      expect.unreachable();
    } catch (error) {
      expect((error as PdfEditError).status).toBe(pdfEditStatus.argument);
    }
    expect(() => stampBytes({ pages: [{ page: 0, content: "गो" }] })).toThrow(PdfEditError);
    expect(() => engine.stamp(pdf, { pictures: [{ kind: "rgba", width: 2, height: 2, pixels: new Uint8Array(4) }], pages: [] })).toThrow(PdfEditError);
  });
});
