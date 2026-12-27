import { describe, it, expect, beforeAll } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { createPdfEditEngine, type PdfEditEngine } from "../../engines/pdfedit/js/pdfedit";
import { createPdfRenderEngine, type PdfRenderEngine } from "../../engines/pdfrender/js/pdfrender";
import { checkNumberOptions, numberContent, numberLabels, pageNumberStamp, type PageNumberOptions } from "../../apps/web/src/lib/pdf-page-numbers";
import { capHeight, textWidth } from "../../apps/web/src/lib/pdf-stamp";
import { searchTools } from "../../packages/tool-registry/src/index";

let engine: PdfEditEngine;
let render: PdfRenderEngine;

beforeAll(async () => {
  expect(existsSync("engines/pdfedit/build/pdfedit.wasm"), "run `pnpm build:wasm` first").toBe(true);
  engine = await createPdfEditEngine(readFileSync("engines/pdfedit/build/pdfedit.wasm"));
  render = await createPdfRenderEngine(readFileSync("engines/pdfrender/build/pdfrender.wasm"));
});

/** A PDF of the given page dictionaries (without /Type and /Parent), each with no content of its own. */
function pdfOf(pages: string[]) {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${pages.map((_, i) => `${i + 3} 0 R`).join(" ")}] /Count ${pages.length} >>`,
    ...pages.map((page) => `<< /Type /Page /Parent 2 0 R ${page} >>`),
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

/** Dark pixels in a box (in points from the top left of the page as shown), drawn at one pixel per point. */
function ink(bytes: Uint8Array, page: number, box: [number, number, number, number]) {
  render.open(bytes);
  try {
    const size = render.pageSize(page);
    const width = Math.round(size.width), height = Math.round(size.height);
    const { pixels } = render.render(page, width, height);
    let dark = 0;
    for (let y = box[1]; y < box[3]; y++) {
      for (let x = box[0]; x < box[2]; x++) if (pixels[(y * width + x) * 4] < 128) dark++;
    }
    return dark;
  } finally {
    render.close();
  }
}

const base: PageNumberOptions = { spot: "bottom", format: "n", start: 1, size: 12, margin: 20, skipFirst: false };

describe("Add page numbers: labels and places", () => {
  it("is found by searching for page numbers or Bates numbering", () => {
    expect(searchTools("bates").map((tool) => tool.id)).toContain("page-numbers-pdf");
    expect(searchTools("page numbers")[0].id).toBe("page-numbers-pdf");
  });

  it("writes the four styles, counting from the first number to the last", () => {
    const pages = [0, 1, 2];
    expect(numberLabels(pages, base).map(({ label }) => label)).toEqual(["1", "2", "3"]);
    expect(numberLabels(pages, { ...base, format: "page-n" }).map(({ label }) => label)).toEqual(["Page 1", "Page 2", "Page 3"]);
    expect(numberLabels(pages, { ...base, format: "n-of-total" }).map(({ label }) => label)).toEqual(["1 of 3", "2 of 3", "3 of 3"]);
    expect(numberLabels(pages, { ...base, format: "page-n-of-total", start: 5 }).map(({ label }) => label))
      .toEqual(["Page 5 of 7", "Page 6 of 7", "Page 7 of 7"]);
  });

  it("skips a cover page: the next page gets the first number", () => {
    expect(numberLabels([0, 1, 2], { ...base, skipFirst: true, format: "n-of-total" }))
      .toEqual([{ page: 1, label: "1 of 2" }, { page: 2, label: "2 of 2" }]);
    // Only page 1 of the PDF is the cover, not the first page of a range.
    expect(numberLabels([2, 3], { ...base, skipFirst: true })).toEqual([{ page: 2, label: "1" }, { page: 3, label: "2" }]);
  });

  it("writes Bates numbers: prefix and zero-padded number", () => {
    const bates = { ...base, start: 123, bates: { prefix: "ABC", digits: 6 } };
    expect(numberLabels([0, 1], bates).map(({ label }) => label)).toEqual(["ABC000123", "ABC000124"]);
    expect(numberLabels([0], { ...bates, start: 1234567, bates: { prefix: "", digits: 3 } })[0].label).toBe("1234567");
  });

  it("checks the options in plain words", () => {
    expect(checkNumberOptions(base)).toBe("");
    expect(checkNumberOptions({ ...base, start: -1 })).toMatch(/whole number/);
    expect(checkNumberOptions({ ...base, start: 1.5 })).toMatch(/whole number/);
    expect(checkNumberOptions({ ...base, size: 100 })).toMatch(/text size/);
    expect(checkNumberOptions({ ...base, margin: 500 })).toMatch(/distance/);
    expect(checkNumberOptions({ ...base, bates: { prefix: "क", digits: 6 } })).toMatch(/English letters/);
    expect(checkNumberOptions({ ...base, bates: { prefix: "A", digits: 0 } })).toMatch(/digits/);
    expect(() => pageNumberStamp([{ width: 100, height: 100 }], [0], { ...base, skipFirst: true })).toThrow(/No pages are left/);
  });

  it("places the number at each of the six spots", () => {
    const page = { width: 600, height: 800 };
    const width = textWidth("12", 12);
    const at = (spot: PageNumberOptions["spot"]) => {
      const [, x, y] = /rg (\S+) (\S+) Td/.exec(numberContent(page, "12", { ...base, spot }))!;
      return [Number(x), Number(y)];
    };
    expect(at("bottom-left")).toEqual([20, 20]);
    expect(at("bottom")[0]).toBeCloseTo((600 - width) / 2, 2);
    expect(at("bottom-right")[0]).toBeCloseTo(600 - 20 - width, 2);
    expect(at("top-left")[1]).toBeCloseTo(800 - 20 - 12 * capHeight, 2);
    expect(at("top")[1]).toBeCloseTo(800 - 20 - 12 * capHeight, 2);
    expect(at("top-right")[0]).toBeCloseTo(600 - 20 - width, 2);
    expect(numberContent(page, "(1)", base)).toContain("(\\(1\\)) Tj");
  });
});

describe("Add page numbers (qpdf, WebAssembly)", () => {
  it("draws each number where the page shows it, also on a turned page with an offset crop box", () => {
    const pdf = pdfOf(["/MediaBox [0 0 300 200]", "/MediaBox [0 0 400 300] /CropBox [50 40 350 240] /Rotate 90", "/MediaBox [0 0 300 200] /Rotate 180"]);
    const sizes = engine.pageSizes(pdf);
    expect(sizes).toEqual([{ width: 300, height: 200 }, { width: 200, height: 300 }, { width: 300, height: 200 }]);
    const stamp = pageNumberStamp(sizes, [0, 1, 2], { ...base, spot: "bottom-right", size: 20, margin: 10, format: "n-of-total" });
    const { bytes, pages } = engine.stamp(pdf, stamp);
    expect(pages).toBe(3);
    expect(Buffer.from(bytes).toString("latin1")).toContain("/AllooStamp1");
    // Bottom right as shown: ink there and nowhere else.
    expect(ink(bytes, 0, [200, 160, 300, 200])).toBeGreaterThan(30);
    expect(ink(bytes, 0, [0, 0, 300, 140])).toBe(0);
    expect(ink(bytes, 1, [100, 260, 200, 300])).toBeGreaterThan(30);
    expect(ink(bytes, 1, [0, 0, 200, 240])).toBe(0);
    expect(ink(bytes, 2, [200, 160, 300, 200])).toBeGreaterThan(30);
    expect(ink(bytes, 2, [0, 0, 300, 140])).toBe(0);
  });

  it("numbers only the chosen pages and leaves the cover blank", () => {
    const pdf = pdfOf(["/MediaBox [0 0 200 200]", "/MediaBox [0 0 200 200]", "/MediaBox [0 0 200 200]"]);
    const { bytes } = engine.stamp(pdf, pageNumberStamp(engine.pageSizes(pdf), [0, 1, 2], { ...base, size: 20, skipFirst: true }));
    expect(ink(bytes, 0, [0, 0, 200, 200])).toBe(0);
    expect(ink(bytes, 1, [60, 140, 140, 200])).toBeGreaterThan(20);
    expect(ink(bytes, 2, [60, 140, 140, 200])).toBeGreaterThan(20);
  });

  it("writes Bates numbers wide enough to read on the page", () => {
    const pdf = pdfOf(["/MediaBox [0 0 300 100]"]);
    const { bytes } = engine.stamp(pdf, pageNumberStamp(engine.pageSizes(pdf), [0], { ...base, size: 14, spot: "top-left", bates: { prefix: "ABC", digits: 6 } }));
    // "ABC000001" in 14 point Helvetica is about 75 points wide, from 20 points in.
    const width = textWidth("ABC000001", 14);
    expect(width).toBeCloseTo(75.5, 0);
    expect(ink(bytes, 0, [20, 15, 20 + Math.floor(width / 2), 40])).toBeGreaterThan(20);
    expect(ink(bytes, 0, [20 + Math.floor(width / 2), 15, 20 + Math.floor(width) - 2, 40])).toBeGreaterThan(20);
    expect(ink(bytes, 0, [Math.ceil(width) + 25, 0, 300, 100])).toBe(0);
  });
});
