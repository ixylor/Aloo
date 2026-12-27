import { describe, it, expect, beforeAll } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { createPdfEditEngine, PdfEditError, pdfEditStatus, type PdfEditEngine } from "../../engines/pdfedit/js/pdfedit";
import { createPdfRenderEngine, type PdfRenderEngine } from "../../engines/pdfrender/js/pdfrender";
import { blankSizes, pagesOf, type OrganizePage } from "../../apps/web/src/lib/pdf-organize";

let engine: PdfEditEngine;
let render: PdfRenderEngine;

beforeAll(async () => {
  expect(existsSync("engines/pdfedit/build/pdfedit.wasm"), "run `pnpm build:wasm` first").toBe(true);
  engine = await createPdfEditEngine(readFileSync("engines/pdfedit/build/pdfedit.wasm"));
  render = await createPdfRenderEngine(readFileSync("engines/pdfrender/build/pdfrender.wasm"));
});

/** A PDF of text pages "<label> page <n>", `width` × `height` points, with a correct index. */
function textPdf(pages: number, label: string, width = 612, height = 792) {
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${Array.from({ length: pages }, (_, i) => `${3 + i * 2} 0 R`).join(" ")}] /Count ${pages} >>`];
  for (let i = 0; i < pages; i++) {
    const text = `BT /F1 24 Tf 40 40 Td (${label} page ${i + 1}) Tj ET`;
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Contents ${4 + i * 2} 0 R ` +
      "/Resources << /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >> >>");
    objects.push(`<< /Length ${text.length} >>\nstream\n${text}\nendstream`);
  }
  let body = "%PDF-1.4\n";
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

/** Writes the organized pages the way the worker does (blank pages from openBlank). */
function organize(sources: number[], pages: OrganizePage[]) {
  const sizes = blankSizes(pages, (source, page) => engine.pageSize(sources[source], page));
  const blanks: number[] = [];
  try {
    return engine.write(pages.map((page, index) => {
      if ("blank" in page) {
        const blank = engine.openBlank(sizes[index]!.width, sizes[index]!.height);
        blanks.push(blank);
        return { document: blank, page: 0, turn: page.turn };
      }
      return { document: sources[page.source], page: page.page, turn: page.turn };
    }));
  } finally {
    for (const blank of blanks) engine.close(blank);
  }
}

describe("Organize PDF pages: engine calls", () => {
  it("opens a PDF that needs a password, with it; a wrong one is refused without repeating it", () => {
    const plain = textPdf(2, "Locked");
    const locked = engine.protect(plain, "Asha1990").bytes;
    expect(() => engine.open(locked)).toThrow(PdfEditError);
    let wrong: unknown;
    try {
      engine.openWithPassword(locked, "asha1990");
    } catch (error) {
      wrong = error;
    }
    expect(wrong).toBeInstanceOf(PdfEditError);
    expect((wrong as PdfEditError).status).toBe(pdfEditStatus.wrongPassword);
    expect(`${(wrong as Error).message} ${(wrong as PdfEditError).detail}`).not.toContain("asha1990");

    const document = engine.openWithPassword(locked, "Asha1990");
    try {
      expect(engine.pages(document)).toBe(2);
      const written = engine.write([{ document, page: 1 }, { document, page: 0 }]);
      expect(latin(written)).not.toContain("/Encrypt");
      expect(engine.lockState(written)).toBe("none");
    } finally {
      engine.close(document);
    }
  });

  it("reorders, turns, deletes, adds pages from another PDF and blank pages of the right size", () => {
    const first = engine.open(textPdf(3, "First"));
    const second = engine.open(textPdf(2, "Second", 842, 595));
    try {
      expect(engine.pageSize(first, 0)).toEqual({ width: 612, height: 792 });
      expect(engine.pageSize(second, 1)).toEqual({ width: 842, height: 595 });
      const [a1, , a3] = pagesOf(0, 3, 1);
      const [b1, b2] = pagesOf(1, 2, 10);
      const pages: OrganizePage[] = [
        { ...a3, turn: 90 }, a1, { id: 20, blank: "same", turn: 0 }, b2, { id: 21, blank: "same", turn: 0 },
        { id: 22, blank: "a4", turn: 0 }, b1,
      ];
      const bytes = organize([first, second], pages);
      const written = engine.open(bytes);
      try {
        expect(engine.pages(written)).toBe(7);
        expect([0, 1, 2, 3, 4, 5, 6].map((page) => engine.pageSize(written, page))).toEqual([
          { width: 792, height: 612 }, { width: 612, height: 792 }, { width: 612, height: 792 },
          { width: 842, height: 595 }, { width: 842, height: 595 }, { width: 595, height: 842 }, { width: 842, height: 595 },
        ]);
      } finally {
        engine.close(written);
      }
      render.open(bytes);
      try {
        expect(render.pageCount()).toBe(7);
        // A blank page is all white.
        const blank = render.render(2, 30, 40);
        expect(blank.pixels.every((value) => value === 255)).toBe(true);
        const page = render.render(1, 306, 396);
        expect(page.pixels.some((value) => value < 128)).toBe(true);
      } finally {
        render.close();
      }
    } finally {
      engine.close(first);
      engine.close(second);
    }
  });

  it("refuses blank pages of impossible sizes and pages that are not there", () => {
    expect(() => engine.openBlank(2, 100)).toThrow(PdfEditError);
    expect(() => engine.openBlank(100, 20000)).toThrow(PdfEditError);
    const document = engine.open(textPdf(1, "One"));
    try {
      expect(() => engine.pageSize(document, 1)).toThrow(PdfEditError);
    } finally {
      engine.close(document);
    }
  });

  it("handles a 600-page PDF: sizes and a full reorder in well under a few seconds", () => {
    const document = engine.open(textPdf(600, "Big"));
    try {
      const started = performance.now();
      const pages = pagesOf(0, 600, 1).reverse();
      const bytes = organize([document], pages);
      const written = engine.open(bytes);
      expect(engine.pages(written)).toBe(600);
      engine.close(written);
      expect(performance.now() - started).toBeLessThan(10000);
    } finally {
      engine.close(document);
    }
  });
});
