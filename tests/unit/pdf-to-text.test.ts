import { describe, it, expect, beforeAll } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { createPdfRenderEngine, PdfRenderError, type PdfRenderEngine } from "../../engines/pdfrender/js/pdfrender";
import { createPdfEditEngine, type PdfEditEngine } from "../../engines/pdfedit/js/pdfedit";
import {
  formatPage, formatPages, joinLines, noTextMessage, pageMark, pageParagraphs, textFileName, type LineBox,
} from "../../apps/web/src/lib/pdf-text";

const WASM = "engines/pdfrender/build/pdfrender.wasm";
let engine: PdfRenderEngine;
let editor: PdfEditEngine;

beforeAll(async () => {
  expect(existsSync(WASM), "run `pnpm build:wasm` first").toBe(true);
  engine = await createPdfRenderEngine(readFileSync(WASM));
  editor = await createPdfEditEngine(readFileSync("engines/pdfedit/build/pdfedit.wasm"));
});

/** A PDF from numbered objects (1 is the catalog). */
function pdfOf(objects: string[]) {
  let text = "%PDF-1.4\n";
  const offsets = objects.map((body, index) => {
    const at = Buffer.byteLength(text, "latin1");
    text += `${index + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const start = Buffer.byteLength(text, "latin1");
  text += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((at) => `${String(at).padStart(10, "0")} 00000 n \n`).join("")}`;
  text += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(text, "latin1"));
}

const stream = (content: string) => `<< /Length ${Buffer.byteLength(content, "latin1")} >>\nstream\n${content}\nendstream`;

/** Codes A to F in a Helvetica font whose ToUnicode map gives Hindi letters: "भारत", then क्ष and ि. */
const hindiMap = stream([
  "/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /Hindi def /CMapType 2 def",
  "1 begincodespacerange <00> <FF> endcodespacerange",
  "6 beginbfchar <41> <092D> <42> <093E> <43> <0930> <44> <0924> <45> <0915094D0937> <46> <093F> endbfchar",
  "endcmap CMapName currentdict /CMap defineresource pop end end",
].join("\n"));

/**
 * Page 1: a heading, a paragraph over two lines with a word split by a hyphen, a second paragraph
 * after a gap, and a Hindi line. Page 2: only a filled square, like a scan. Page 3: one line.
 */
function sample() {
  const page1 = [
    "BT /F1 18 Tf 72 720 Td (Notice) Tj ET",
    "BT /F1 12 Tf 72 690 Td (Forms must be submitted be-) Tj 0 -14 Td (fore the last date.) Tj",
    "0 -30 Td (Late forms are not taken.) Tj ET",
    "BT /F2 12 Tf 72 600 Td <41424344204546> Tj ET",
  ].join("\n");
  return pdfOf([
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R 7 0 R 9 0 R] /Count 3 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /ToUnicode 11 0 R >>",
    stream(page1),
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 8 0 R >>",
    stream("0 0 1 rg 50 50 300 300 re f"),
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 10 0 R >>",
    stream("BT /F1 12 Tf 72 700 Td (Page three) Tj ET"),
    hindiMap,
  ]);
}

describe("PDF to text: reading pages with the page drawer", () => {
  it("reads lines in order with their boxes, Hindi as Unicode, and nothing from a scan", () => {
    expect(engine.open(sample())).toBe(3);
    const lines = engine.pageText(0);
    expect(lines.map((line) => line.text)).toEqual([
      "Notice", "Forms must be submitted be-", "fore the last date.", "Late forms are not taken.", "भारत क्षि",
    ]);
    for (const line of lines) {
      expect(line.left).toBeGreaterThan(70);
      expect(line.top).toBeGreaterThan(line.bottom);
    }
    expect(engine.pageText(1)).toEqual([]);
    expect(engine.pageText(2).map((line) => line.text)).toEqual(["Page three"]);
    expect(() => engine.pageText(3)).toThrow(PdfRenderError);
    engine.close();
  });

  it("reads a locked PDF only with its password", () => {
    const locked = editor.protect(sample(), "Asha 1990").bytes;
    expect(() => engine.open(locked)).toThrow(PdfRenderError);
    expect(engine.open(locked, "Asha 1990")).toBe(3);
    expect(engine.pageText(2).map((line) => line.text)).toEqual(["Page three"]);
    engine.close();
  });

  it("turns the lines into paragraphs and Markdown with page marks", () => {
    engine.open(sample());
    const pages = [0, 1, 2].map((index) => pageParagraphs(index + 1, engine.pageText(index)));
    engine.close();
    expect(pages[0].starts).toEqual([true, true, false, true, true]);
    expect(formatPages(pages, "markdown")).toBe([
      "--- Page 1 ---", "Notice", "Forms must be submitted before the last date.", "Late forms are not taken.", "भारत क्षि",
      "--- Page 2 ---", "--- Page 3 ---", "Page three",
    ].join("\n\n") + "\n");
    expect(formatPages(pages, "plain")).toBe(
      "Notice\nForms must be submitted be-\nfore the last date.\nLate forms are not taken.\nभारत क्षि\n\nPage three\n");
  });
});

describe("PDF to text: paragraphs and files", () => {
  const box = (text: string, top: number, height = 10, left = 72): LineBox => ({ text, left, top, right: left + 100, bottom: top - height });

  it("starts a paragraph at a wide gap, a blank line, a list item or a new column", () => {
    const page = pageParagraphs(4, [
      box("One line", 700), box("goes on here.", 686), box("", 0), box("After a blank line", 672),
      box("• a point", 658), box("1. a number", 644), box("far below", 600), box("next column", 700, 10, 320),
    ]);
    expect(page.page).toBe(4);
    expect(page.lines).toEqual(["One line", "goes on here.", "After a blank line", "• a point", "1. a number", "far below", "next column"]);
    expect(page.starts).toEqual([true, false, true, true, true, true, true]);
  });

  it("joins lines, mending words split with a hyphen only before a small letter", () => {
    expect(joinLines(["infor-", "mation is", "  here "])).toBe("information is here");
    expect(joinLines(["Hindi-", "English"])).toBe("Hindi- English");
    expect(joinLines(["भारत", "देश"])).toBe("भारत देश");
  });

  it("formats an empty page and names the files", () => {
    expect(formatPage({ page: 2, lines: [], starts: [] }, "plain")).toBe("");
    expect(formatPage({ page: 2, lines: [], starts: [] }, "markdown")).toBe(pageMark(2));
    expect(formatPages([], "plain")).toBe("");
    expect(noTextMessage(3)).toBe("Page 3 has no text (it may be a scan). Use OCR PDF to read it.");
    expect(textFileName("Report 2024.PDF", "plain")).toBe("Report 2024.txt");
    expect(textFileName("notes.pdf", "markdown")).toBe("notes.md");
    expect(textFileName(".pdf", "plain")).toBe("pdf-text.txt");
  });
});
