import { describe, it, expect, beforeAll } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { createPdfEditEngine, PdfEditError, type PdfEditEngine } from "../../engines/pdfedit/js/pdfedit";
import { createPdfRenderEngine, type PdfRenderEngine } from "../../engines/pdfrender/js/pdfrender";
import { checkNUpOptions, chooseGrid, papers, perSheetChoices, sheetLayout, type NUpOptions } from "../../apps/web/src/lib/pdf-n-up";

let engine: PdfEditEngine;
let render: PdfRenderEngine;

beforeAll(async () => {
  expect(existsSync("engines/pdfedit/build/pdfedit.wasm"), "run `pnpm build:wasm` first").toBe(true);
  engine = await createPdfEditEngine(readFileSync("engines/pdfedit/build/pdfedit.wasm"));
  render = await createPdfRenderEngine(readFileSync("engines/pdfrender/build/pdfrender.wasm"));
});

/** A PDF whose pages are filled with a colour each (r g b), over the given page dictionaries. */
function pdfOf(pages: { box: string; colour: string }[]) {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${pages.map((_, i) => `${3 + i * 2} 0 R`).join(" ")}] /Count ${pages.length} >>`,
    ...pages.flatMap(({ box, colour }, i) => {
      const content = `${colour} rg -1000 -1000 3000 3000 re f 1 1 1 rg 0 0 20 20 re f`;
      return [
        `<< /Type /Page /Parent 2 0 R ${box} /Contents ${4 + i * 2} 0 R /Resources << >> >>`,
        `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
      ];
    }),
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

/** A sheet drawn at one pixel per point, with the colour at a point from its top left. */
function sheet(bytes: Uint8Array, page = 0) {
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
    };
  } finally {
    render.close();
  }
}

const portrait = { width: 595, height: 842 };
const landscape = { width: 842, height: 595 };
const options: NUpOptions = { perSheet: 2, paper: "a4", order: "across", margin: 0, border: false };

describe("Pages per sheet: layout", () => {
  it("turns the sheet sideways when the pages fit bigger that way", () => {
    expect(chooseGrid(2, "a4", 0, portrait)).toMatchObject({ columns: 2, rows: 1, landscape: true });
    expect(chooseGrid(2, "a4", 0, landscape)).toMatchObject({ columns: 1, rows: 2, landscape: false });
    expect(chooseGrid(4, "a4", 0, portrait)).toMatchObject({ columns: 2, rows: 2, landscape: false });
    expect(chooseGrid(6, "a4", 0, portrait)).toMatchObject({ columns: 3, rows: 2, landscape: true });
    expect(chooseGrid(8, "a4", 0, portrait)).toMatchObject({ columns: 4, rows: 2, landscape: true });
    expect(chooseGrid(9, "letter", 0, portrait)).toMatchObject({ columns: 3, rows: 3, landscape: false });
    expect(chooseGrid(16, "a4", 0, portrait)).toMatchObject({ columns: 4, rows: 4, landscape: false });
    for (const count of perSheetChoices) {
      const { columns, rows } = chooseGrid(count, "a4", 14, portrait);
      expect(columns * rows).toBe(count);
    }
  });

  it("places pages across then down, or down then across, with margins between them", () => {
    const sizes = Array.from({ length: 6 }, () => portrait);
    const across = sheetLayout(sizes, { ...options, perSheet: 4, margin: 10 });
    expect(across).toMatchObject({ sheetWidth: papers.a4.width, sheetHeight: papers.a4.height, sheets: 2, columns: 2, rows: 2, border: 0 });
    const cell = (papers.a4.width - 30) / 2;
    const tall = (papers.a4.height - 30) / 2;
    expect(across.places[0]).toMatchObject({ sheet: 0, page: 0, x: 10, width: cell, height: tall });
    expect(across.places[0].y).toBeCloseTo(papers.a4.height - 10 - tall, 6);
    expect(across.places[1]).toMatchObject({ sheet: 0, x: 20 + cell });
    expect(across.places[1].y).toBeCloseTo(across.places[0].y, 6);
    expect(across.places[2].x).toBe(10);
    expect(across.places[2].y).toBeCloseTo(10, 6);
    expect(across.places[4]).toMatchObject({ sheet: 1, page: 4, x: 10 });
    const down = sheetLayout(sizes, { ...options, perSheet: 4, margin: 10, order: "down" });
    expect(down.places[1].x).toBe(10);
    expect(down.places[1].y).toBeCloseTo(10, 6);
    expect(down.places[2].x).toBe(20 + cell);
    expect(sheetLayout(sizes, { ...options, border: true }).border).toBe(0.5);
  });

  it("checks the options in plain words", () => {
    expect(checkNUpOptions(options)).toBe("");
    expect(checkNUpOptions({ ...options, perSheet: 3 as never })).toMatch(/how many pages/);
    expect(checkNUpOptions({ ...options, margin: 100 })).toMatch(/margin/);
    expect(checkNUpOptions({ ...options, paper: "a3" as never })).toMatch(/A4 or Letter/);
    expect(() => sheetLayout([], options)).toThrow(/no pages/);
  });
});

describe("Pages per sheet (qpdf, WebAssembly)", () => {
  it("puts two pages side by side on a sideways A4 sheet, with borders", () => {
    const pdf = pdfOf([
      { box: "/MediaBox [0 0 595 842]", colour: "1 0 0" },
      { box: "/MediaBox [0 0 595 842]", colour: "0 0 1" },
      { box: "/MediaBox [0 0 595 842]", colour: "0 1 0" },
    ]);
    const layout = sheetLayout(engine.pageSizes(pdf), { ...options, margin: 20, border: true });
    const { bytes, pages } = engine.nUp(pdf, layout);
    expect(pages).toBe(2);
    expect(engine.pageSizes(bytes).map(({ width, height }) => [Math.round(width), Math.round(height)])).toEqual([[842, 595], [842, 595]]);
    expect(Buffer.from(bytes).toString("latin1")).toContain("/Subtype /Form");
    const first = sheet(bytes, 0);
    expect(first.at(200, 300)).toEqual([255, 0, 0]);
    expect(first.at(640, 300)).toEqual([0, 0, 255]);
    // The margin between them stays white; a dark border sits around each page.
    expect(first.at(421, 300)).toEqual([255, 255, 255]);
    const second = sheet(bytes, 1);
    expect(second.at(200, 300)).toEqual([0, 255, 0]);
    expect(second.at(640, 300)).toEqual([255, 255, 255]);
    const edge = layout.places[0];
    const shown = Math.min(edge.width / 595, edge.height / 842);
    const left = edge.x + (edge.width - 595 * shown) / 2;
    const [r, g, b] = first.at(Math.floor(left), 300);
    expect(r + g + b).toBeLessThan(400);
  });

  it("draws a turned page upright as it is shown, and keeps sheets plain (no turn)", () => {
    // A 300 × 200 page turned 90°: shown 200 wide and 300 tall, its white corner square at the top left.
    const pdf = pdfOf([{ box: "/MediaBox [0 0 300 200] /Rotate 90", colour: "1 0 0" }]);
    const layout = sheetLayout(engine.pageSizes(pdf), { ...options, perSheet: 4 });
    expect(layout).toMatchObject({ columns: 2, rows: 2, landscape: false });
    const { bytes } = engine.nUp(pdf, layout);
    expect(Buffer.from(bytes).toString("latin1")).not.toContain("/Rotate");
    const page = sheet(bytes);
    const place = layout.places[0];
    const scale = Math.min(place.width / 200, place.height / 300);
    const left = place.x + (place.width - 200 * scale) / 2;
    const top = papers.a4.height - (place.y + (place.height + 300 * scale) / 2);
    // The white square (20 points, scaled) at the page's shown top left; red elsewhere.
    expect(page.at(left + 5 * scale, top + 5 * scale)).toEqual([255, 255, 255]);
    expect(page.at(left + 100 * scale, top + 150 * scale)).toEqual([255, 0, 0]);
    expect(page.at(left + 5 * scale, top + 295 * scale)).toEqual([255, 0, 0]);
  });

  it("says plainly when a PDF has a password or the layout is wrong", () => {
    const pdf = pdfOf([{ box: "/MediaBox [0 0 100 100]", colour: "1 0 0" }]);
    const layout = sheetLayout(engine.pageSizes(pdf), options);
    expect(() => engine.nUp(engine.protect(pdf, "pw").bytes, layout)).toThrow("This PDF has a password. Unlock it first.");
    expect(() => engine.nUp(pdf, { ...layout, places: [] })).toThrow(PdfEditError);
    expect(() => engine.nUp(pdf, { ...layout, places: [{ ...layout.places[0], page: 4 }] })).toThrow(PdfEditError);
  });
});
