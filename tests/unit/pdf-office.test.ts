import { describe, it, expect, beforeAll } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { createPdfRenderEngine, type PdfRenderEngine } from "../../engines/pdfrender/js/pdfrender";
import {
  findTables, joinWords, layoutPage, layoutText, officeFileName, pageRows, readNumber, sheetRows, wordBlocks, type Word,
} from "../../apps/web/src/lib/pdf-office";

const WASM = "engines/pdfrender/build/pdfrender.wasm";
let engine: PdfRenderEngine;

beforeAll(async () => {
  expect(existsSync(WASM), "run `pnpm build:wasm` first").toBe(true);
  engine = await createPdfRenderEngine(readFileSync(WASM));
});

/** Words of a line starting at `left`, an ordinary space apart, all of one size. */
function line(text: string, left: number, top: number, size = 10, bold = false): Word[] {
  const words: Word[] = [];
  let x = left;
  for (const part of text.split(" ")) {
    const width = part.length * size * 0.5;
    words.push({ text: part, left: x, top, right: x + width, bottom: top + size, size, bold });
    x += width + size * 0.3;
  }
  return words;
}

const indianFormat = (decimals: string) =>
  `[>=10000000]##\\,##\\,##\\,##0${decimals};[>=100000]##\\,##\\,##0${decimals};##,##0${decimals}`;

describe("numbers in cells", () => {
  it("reads Indian and international grouping, rupees, brackets, minus signs and percentages", () => {
    expect(readNumber("1,23,456.78")).toEqual({ value: 123456.78, format: indianFormat(".00") });
    expect(readNumber("12,34,56,789")).toEqual({ value: 123456789, format: indianFormat("") });
    expect(readNumber("12,345.50")).toEqual({ value: 12345.5, format: "#,##0.00" });
    expect(readNumber("1,234,567")).toEqual({ value: 1234567, format: "#,##0" });
    expect(readNumber("₹1,500")).toEqual({ value: 1500, format: '"₹"#,##0' });
    expect(readNumber("₹ 45,000")).toEqual({ value: 45000, format: '"₹"#,##0' });
    expect(readNumber("Rs. 2,50,000/-")).toEqual({
      value: 250000, format: '[>=10000000]"₹"##\\,##\\,##\\,##0;[>=100000]"₹"##\\,##\\,##0;"₹"##,##0',
    });
    expect(readNumber("INR 99.00")).toEqual({ value: 99, format: '"₹"0.00' });
    expect(readNumber("(1,234.00)")).toEqual({ value: -1234, format: "#,##0.00" });
    expect(readNumber("-45")).toEqual({ value: -45 });
    expect(readNumber("−7.5")).toEqual({ value: -7.5, format: "0.0" });
    expect(readNumber("₹ -300")).toEqual({ value: -300, format: '"₹"0' });
    expect(readNumber("12.5%")).toEqual({ value: 0.125, format: "0.0%" });
    expect(readNumber("18%")).toEqual({ value: 0.18, format: "0%" });
    expect(readNumber("3.14")).toEqual({ value: 3.14, format: "0.00" });
    expect(readNumber("2024")).toEqual({ value: 2024 });
    expect(readNumber(" 42 ")).toEqual({ value: 42 });
  });

  it("keeps codes, long digit strings, dates and odd groupings as text", () => {
    for (const text of ["0123", "007", "9876543210", "123456789012", "1234 5678 9012", "12/03/2024", "2024-03-12", "abc", "1,2,3",
      "1,234,56", "12,3456", "1.2.3", "", "-", "₹", "%", "1e5", "Infinity", "12 kg", "1234567890123456.5"]) {
      expect(readNumber(text), text).toBeUndefined();
    }
  });
});

describe("laying out a page", () => {
  /** A heading, a paragraph over two lines, a table with a bold header row, a picture and a closing line. */
  function notice() {
    const words: Word[] = [
      ...line("Fee notice", 72, 50, 18, true),
      ...line("Students must pay the fees be-", 72, 90),
      ...line("fore the last date.", 72, 102),
      // The table is drawn a column at a time: the layout must not depend on drawing order.
      ...line("Item", 72, 140, 10, true), ...line("Tuition", 72, 152), ...line("Hostel fee", 72, 164),
      ...line("Qty", 250, 140, 10, true), ...line("1", 250, 152), ...line("2", 250, 164),
      ...line("Amount", 400, 140, 10, true), ...line("1,23,456.78", 400, 152), ...line("₹ 45,000", 400, 164),
      ...line("Pay at the office.", 72, 320),
      ...line("भारत सरकार", 72, 340),
    ];
    const pictures = [
      { left: 0, top: 0, right: 612, bottom: 792 },  // a background under the text
      { left: 72, top: 200, right: 272, bottom: 300 },
      { left: 72, top: 200, right: 272, bottom: 300 },  // drawn twice
      { left: 300, top: 300, right: 305, bottom: 305 },  // a dot
    ];
    return layoutPage(words, pictures, 612, 792);
  }

  it("finds the heading, mends the paragraph, finds the table and puts the picture in reading order", () => {
    const layout = notice();
    expect(layout.bodySize).toBe(10);
    expect(layout.blocks.map((block) => block.kind)).toEqual(["paragraph", "paragraph", "table", "picture", "paragraph", "paragraph"]);
    const [heading, paragraph, table, picture, closing, hindi] = layout.blocks;
    expect(heading).toMatchObject({ kind: "paragraph", text: "Fee notice", heading: 1, bold: true });
    expect(paragraph).toMatchObject({ kind: "paragraph", text: "Students must pay the fees before the last date.", heading: 0, lines: 2 });
    expect(table).toMatchObject({
      kind: "table", boldFirstRow: true,
      rows: [["Item", "Qty", "Amount"], ["Tuition", "1", "1,23,456.78"], ["Hostel fee", "2", "₹ 45,000"]],
    });
    expect(table.kind === "table" && table.columns.length).toBe(3);
    expect(picture).toMatchObject({ kind: "picture", index: 1, box: { left: 72, top: 200 } });
    expect(closing).toMatchObject({ text: "Pay at the office." });
    expect(hindi).toMatchObject({ text: "भारत सरकार" });
  });

  it("makes sheet rows with numbers as numbers and Word blocks with the picture", () => {
    const layout = notice();
    const sheet = sheetRows(layout);
    expect(sheet.rows).toEqual([
      ["Fee notice"],
      ["Students must pay the fees before the last date."],
      [],
      ["Item", "Qty", "Amount"],
      ["Tuition", { value: 1 }, { value: 123456.78, format: indianFormat(".00") }],
      ["Hostel fee", { value: 2 }, { value: 45000, format: '"₹"#,##0' }],
      [],
      ["Pay at the office."],
      ["भारत सरकार"],
    ]);
    expect(sheet.boldRows).toEqual([0, 3]);
    expect(sheet.widths!.length).toBe(3);
    const picture = { data: new Blob(["x"]), type: "jpeg" as const, width: 200, height: 100 };
    const blocks = wordBlocks(layout, (index) => (index === 1 ? picture : undefined));
    expect(blocks.map((block) => block.kind)).toEqual(["paragraph", "paragraph", "table", "picture", "paragraph", "paragraph"]);
    expect(blocks[0]).toMatchObject({ heading: 1 });
    expect(blocks[1]).toMatchObject({ size: undefined, heading: undefined });
    expect(blocks[2]).toMatchObject({ widths: [178, 150, expect.any(Number)] });
    expect(layoutText(layout).split("\n")).toContain("Item\tQty\tAmount");
  });

  it("joins words in a row whatever order they come in, and splits pieces at wide gaps", () => {
    const words = [...line("Date: 12-03-2024", 400, 100), ...line("Name: Asha Devi", 72, 101)].reverse();
    const rows = pageRows(words);
    expect(rows.length).toBe(1);
    expect(rows[0].pieces.map((piece) => piece.map((word) => word.text).join(" "))).toEqual(["Name: Asha Devi", "Date: 12-03-2024"]);
    // One row of pieces is a form line, not a table; it stays one paragraph with a tab.
    expect(findTables(rows)).toEqual([]);
    expect(layoutPage(words, [], 612, 792).blocks).toMatchObject([{ kind: "paragraph", text: "Name: Asha Devi\tDate: 12-03-2024" }]);
  });

  it("starts paragraphs at gaps, list items and short lines that end a sentence", () => {
    const words = [
      ...line("First paragraph ends here.", 72, 100), ...line("Second one starts after a gap", 72, 130),
      ...line("and goes on.", 72, 142), ...line("1. A list item", 72, 154), ...line("2. Another item", 72, 166),
    ];
    expect(layoutPage(words, [], 612, 792).blocks.map((block) => block.kind === "paragraph" && block.text)).toEqual([
      "First paragraph ends here.", "Second one starts after a gap and goes on.", "1. A list item", "2. Another item",
    ]);
  });

  it("keeps a scanned page's picture when there is no text, and leaves an empty page empty", () => {
    expect(layoutPage([], [{ left: 0, top: 0, right: 612, bottom: 792 }], 612, 792).blocks).toMatchObject([{ kind: "picture", index: 0 }]);
    expect(layoutPage([], [], 612, 792).blocks).toEqual([]);
    expect(sheetRows(layoutPage([], [], 612, 792)).rows).toEqual([]);
  });

  it("joins words and names files", () => {
    expect(joinWords(["infor-", "mation", "is", "free-", "Form"])).toBe("information is free- Form");
    expect(officeFileName("Bank statement.PDF", "excel")).toBe("Bank statement.xlsx");
    expect(officeFileName("a/b:c.pdf", "word")).toBe("a-b-c.docx");
    expect(officeFileName(".pdf", "powerpoint")).toBe("document.pptx");
  });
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

const stream = (content: string, dictionary = "") => `<< ${dictionary} /Length ${Buffer.byteLength(content, "latin1")} >>\nstream\n${content}\nendstream`;

/** Page 1: a bold heading, a paragraph, a table drawn a column at a time and a picture. Page 2: turned a quarter. */
function statement() {
  const content = [
    "BT /F2 18 Tf 72 740 Td (Statement) Tj ET",
    "BT /F1 11 Tf 72 710 Td (Payments made this month are listed below.) Tj ET",
    "BT /F2 11 Tf 72 680 Td (Date) Tj ET",
    "BT /F1 11 Tf 72 664 Td (Opening) Tj 0 -16 Td (Rent) Tj 0 -16 Td (Fees) Tj ET",
    "BT /F2 11 Tf 300 680 Td (Amount) Tj ET",
    "BT /F1 11 Tf 300 664 Td (1,23,456.78) Tj 0 -16 Td (12,500.00) Tj 0 -16 Td (950) Tj ET",
    "q 120 0 0 60 72 500 cm /Im1 Do Q",
  ].join("\n");
  return pdfOf([
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R 8 0 R] /Count 2 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> /XObject << /Im1 6 0 R >> >> /Contents 7 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>",
    stream("FF000000FF000000FFFFFFFF>", "/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /ASCIIHexDecode"),
    stream(content),
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Rotate 90 /Resources << /Font << /F1 4 0 R >> >> /Contents 9 0 R >>",
    stream("BT /F1 12 Tf 72 700 Td (Turned) Tj ET"),
  ]);
}

describe("reading a PDF page for Office files with the page drawer", () => {
  it("gives words with boxes from the top left, sizes and bold, and the pictures", () => {
    expect(engine.open(statement())).toBe(2);
    const words = engine.pageWords(0);
    const heading = words.find((word) => word.text === "Statement")!;
    expect(heading.bold).toBe(true);
    expect(heading.top).toBeGreaterThan(30);
    expect(heading.top).toBeLessThan(60);
    const rent = words.find((word) => word.text === "Rent")!;
    expect(rent.bold).toBe(false);
    expect(heading.size).toBeGreaterThan(rent.size * 1.4);
    expect(engine.pagePictures(0)).toEqual([{ left: 72, top: 232, right: 192, bottom: 292 }]);

    const layout = layoutPage(words, engine.pagePictures(0), 612, 792);
    expect(layout.blocks.map((block) => block.kind)).toEqual(["paragraph", "paragraph", "table", "picture"]);
    expect(layout.blocks[0]).toMatchObject({ text: "Statement", heading: 1 });
    expect(layout.blocks[2]).toMatchObject({
      rows: [["Date", "Amount"], ["Opening", "1,23,456.78"], ["Rent", "12,500.00"], ["Fees", "950"]], boldFirstRow: true,
    });
    const sheet = sheetRows(layout);
    expect(sheet.rows).toContainEqual(["Opening", { value: 123456.78, format: indianFormat(".00") }]);
    expect(sheet.rows).toContainEqual(["Fees", { value: 950 }]);

    // A turned page: boxes are on the page as shown (792 wide, 612 tall).
    const turned = engine.pageWords(1);
    expect(turned.map((word) => word.text)).toEqual(["Turned"]);
    expect(turned[0].right).toBeLessThanOrEqual(792);
    expect(turned[0].bottom).toBeLessThanOrEqual(612);
    expect(engine.pagePictures(1)).toEqual([]);
    expect(() => engine.pageWords(2)).toThrow();
    engine.close();
  });
});
