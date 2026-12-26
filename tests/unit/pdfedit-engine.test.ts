import { describe, it, expect, beforeAll } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { createPdfEditEngine, PdfEditError, pdfEditStatus, type PdfEditEngine } from "../../engines/pdfedit/js/pdfedit";
import { createPdfEngine, type JpegInfo, type PdfEngine } from "../../engines/pdf/js/pdf";
import { createJpegEngine } from "../../engines/image/js/jpeg";
import { pageLayout } from "../../apps/web/src/lib/pdf-layout";
import {
  baseName, editedName, everyN, everyPage, keepPages, mergedName, pageCount, parseRanges, partName, removePages, turns,
} from "../../apps/web/src/lib/pdf-pages";

const WASM = "engines/pdfedit/build/pdfedit.wasm";
let engine: PdfEditEngine;
let writer: PdfEngine;
let jpeg: Awaited<ReturnType<typeof createJpegEngine>>;

beforeAll(async () => {
  expect(existsSync(WASM), "run `pnpm build:wasm` first").toBe(true);
  engine = await createPdfEditEngine(readFileSync(WASM));
  writer = await createPdfEngine(readFileSync("engines/pdf/build/pdf.wasm"));
  jpeg = await createJpegEngine(readFileSync("engines/image/build/image.wasm"));
});

/** A PDF of `count` pages from Alloo's own PDF writer; page i shows a (40 + i) × 30 picture. */
async function makePdf(count: number) {
  const pdf = writer.createDocument();
  for (let i = 0; i < count; i++) {
    const width = 40 + i, height = 30;
    const rgba = new Uint8ClampedArray(width * height * 4).fill(200);
    const image = jpeg.encode(rgba, width, height, 80);
    const info = writer.jpegInfo(image) as JpegInfo;
    pdf.addJpeg(new Blob([image]), info, pageLayout(width, height, { size: "a4", turn: "auto", margin: "small" }));
  }
  return new Uint8Array(await pdf.finish().arrayBuffer());
}

const text = (bytes: Uint8Array) => Buffer.from(bytes).toString("latin1");

/** The file's structure: header, end marker, and a cross-reference table that startxref points at. */
function checkStructure(bytes: Uint8Array) {
  const content = text(bytes);
  expect(content.startsWith("%PDF-1.")).toBe(true);
  expect(content.trimEnd().endsWith("%%EOF")).toBe(true);
  const start = /startxref\s+(\d+)\s+%%EOF\s*$/.exec(content);
  expect(start).not.toBeNull();
  const offset = Number(start![1]);
  expect(content.slice(offset, offset + 4)).toBe("xref");
  // Every in-use entry points at its own object.
  const table = /^xref\s+0 (\d+)\s+/.exec(content.slice(offset))!;
  const entries = content.slice(offset + table[0].length).split(/\r?\n/).slice(0, Number(table[1]));
  entries.forEach((entry, object) => {
    const [where, , kind] = entry.trim().split(/\s+/);
    if (kind === "n") expect(content.slice(Number(where), Number(where) + 20)).toMatch(new RegExp(`^${object} 0 obj`));
  });
}

function pagesOf(bytes: Uint8Array) {
  const document = engine.open(bytes);
  try {
    return engine.pages(document);
  } finally {
    engine.close(document);
  }
}

/** MediaBox widths of each page, in order, to tell pages apart. */
function pictureWidths(bytes: Uint8Array) {
  return [...text(bytes).matchAll(/\/Width (\d+)/g)].map((match) => Number(match[1]));
}

describe("PDF page engine (qpdf, WebAssembly)", () => {
  it("merges two PDFs: 2 + 3 pages make 5, in order", async () => {
    const first = engine.open(await makePdf(2));
    const second = engine.open(await makePdf(3));
    try {
      expect(engine.pages(first)).toBe(2);
      expect(engine.pages(second)).toBe(3);
      const merged = engine.write([
        ...[0, 1].map((page) => ({ document: first, page })),
        ...[0, 1, 2].map((page) => ({ document: second, page })),
      ]);
      checkStructure(merged);
      expect(pagesOf(merged)).toBe(5);
      expect(pictureWidths(merged).sort()).toEqual([40, 40, 41, 41, 42]);
    } finally {
      engine.close(first);
      engine.close(second);
    }
  });

  it("splits a 3-page PDF into 3 one-page files that each hold only their own picture", async () => {
    const source = await makePdf(3);
    const document = engine.open(source);
    try {
      for (const page of [0, 1, 2]) {
        const part = engine.write([{ document, page }]);
        checkStructure(part);
        expect(pagesOf(part)).toBe(1);
        expect(pictureWidths(part)).toEqual([40 + page]);
        expect(part.length).toBeLessThan(source.length);
      }
    } finally {
      engine.close(document);
    }
  });

  it("keeps, removes and repeats pages", async () => {
    const document = engine.open(await makePdf(4));
    try {
      const kept = engine.write([3, 0].map((page) => ({ document, page })));
      expect(pagesOf(kept)).toBe(2);
      expect(pictureWidths(kept).sort()).toEqual([40, 43]);
      const twice = engine.write([1, 1].map((page) => ({ document, page })));
      checkStructure(twice);
      expect(pagesOf(twice)).toBe(2);
    } finally {
      engine.close(document);
    }
  });

  it("turns chosen pages and sets /Rotate", async () => {
    const document = engine.open(await makePdf(3));
    try {
      const turned = engine.write([{ document, page: 0, turn: 90 }, { document, page: 1 }, { document, page: 2, turn: 180 }]);
      checkStructure(turned);
      expect(pagesOf(turned)).toBe(3);
      const rotations = [...text(turned).matchAll(/\/Rotate (\d+)/g)].map((match) => Number(match[1])).sort();
      expect(rotations).toEqual([180, 90].sort());
      // Turning again adds to the turn already there.
      const again = engine.open(turned);
      try {
        const twice = engine.write([{ document: again, page: 0, turn: 270 }]);
        expect(text(twice)).toMatch(/\/Rotate 0\b/);
      } finally {
        engine.close(again);
      }
    } finally {
      engine.close(document);
    }
  });

  it("says plainly when a PDF has a password, is damaged, or pages are out of range", async () => {
    const locked = new TextEncoder().encode(
      "%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n" +
      "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n" +
      "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] >>\nendobj\n" +
      "4 0 obj\n<< /Filter /Standard /V 1 /R 2 /P -4 /O <" + "ab".repeat(32) + "> /U <" + "cd".repeat(32) + "> >>\nendobj\n" +
      "trailer\n<< /Size 5 /Root 1 0 R /Encrypt 4 0 R /ID [<" + "00".repeat(16) + "> <" + "00".repeat(16) + ">] >>\n%%EOF\n");
    expect(() => engine.open(locked)).toThrow("This PDF has a password. Unlock it first.");
    try {
      engine.open(new TextEncoder().encode("not a pdf at all"));
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(PdfEditError);
      expect((error as PdfEditError).status).toBe(pdfEditStatus.damaged);
      expect((error as PdfEditError).detail.length).toBeGreaterThan(0);
    }
    const document = engine.open(await makePdf(1));
    try {
      expect(() => engine.write([{ document, page: 1 }])).toThrow(PdfEditError);
      expect(() => engine.write([])).toThrow(PdfEditError);
      expect(engine.pages(document)).toBe(1);
    } finally {
      engine.close(document);
    }
    expect(() => engine.pages(document)).toThrow(PdfEditError);
  });

  it("frees what it uses: many rounds do not grow memory without end", async () => {
    const source = await makePdf(3);
    for (let round = 0; round < 3; round++) {
      const document = engine.open(source);
      engine.write([{ document, page: 0 }]);
      engine.close(document);
    }
    const settled = engine.memoryBytes();
    for (let round = 0; round < 40; round++) {
      const document = engine.open(source);
      engine.write([0, 1, 2].map((page) => ({ document, page })));
      engine.close(document);
    }
    expect(engine.memoryBytes()).toBeLessThanOrEqual(settled + 2 * 1024 * 1024);
  });
});

describe("page ranges and split plans", () => {
  it("reads ranges like 1-3, 5, 8-", () => {
    expect(parseRanges("1-3, 5, 8-", 10)).toEqual({ groups: [[1, 2, 3], [5], [8, 9, 10]] });
    expect(parseRanges(" -2 ; 4 to 5 ", 6)).toEqual({ groups: [[1, 2], [4, 5]] });
    expect(parseRanges("3-1", 3)).toEqual({ groups: [[3, 2, 1]] });
    expect(parseRanges("", 3)).toHaveProperty("problem");
    expect(parseRanges("2-x", 3)).toEqual({ problem: "“2-x” is not a page or a range like 2-5." });
    expect(parseRanges("4", 3)).toEqual({ problem: "Page 4 is past the end: this PDF has 3 pages." });
    expect(parseRanges("0", 3)).toEqual({ problem: "Pages start at 1." });
    expect(parseRanges("-", 3)).toHaveProperty("problem");
  });

  it("plans splits, keeps and removes", () => {
    expect(everyPage(3)).toEqual([[1], [2], [3]]);
    expect(everyN(5, 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(keepPages([[5, 4], [1], [4]])).toEqual([1, 4, 5]);
    expect(removePages([[2, 3]], 4)).toEqual([1, 4]);
    expect(turns(3, 90, [2])).toEqual([0, 90, 0]);
    expect(turns(2, 180, "all")).toEqual([180, 180]);
  });

  it("names files plainly", () => {
    expect(baseName("Report.PDF")).toBe("Report");
    expect(partName("report.pdf", [5])).toBe("report-page-5.pdf");
    expect(partName("report.pdf", [1, 2, 3])).toBe("report-pages-1-3.pdf");
    expect(partName("report.pdf", [1, 3])).toBe("report-pages-1,3.pdf");
    expect(partName("report.pdf", [1, 3, 5, 7, 9, 11, 13])).toBe("report-pages-1-and-6-more.pdf");
    expect(editedName("scan.pdf", "rotated")).toBe("scan-rotated.pdf");
    expect(mergedName(["a.pdf", "b.pdf"])).toBe("a-merged.pdf");
    expect(pageCount(1)).toBe("1 page");
    expect(pageCount(2)).toBe("2 pages");
  });
});
