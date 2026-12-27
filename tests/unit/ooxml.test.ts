import { describe, it, expect, beforeAll } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { createArchiveEngine, type ArchiveEngine } from "../../engines/archive/js/archive";
import {
  columnName, docx, emu, officeTypes, pptx, sheetName, twips, xlsx, xmlText, type Part, type Picture,
} from "../../apps/web/src/lib/ooxml";
import { all, checkPackage, parseXml, readDocx, readPptx, readXlsx, unzip } from "./ooxml-reader";

const WASM = "engines/archive/build/archive.wasm";
let archive: ArchiveEngine;

beforeAll(async () => {
  expect(existsSync(WASM), "run `pnpm build:wasm` first").toBe(true);
  archive = await createArchiveEngine(readFileSync(WASM));
});

const created = new Date("2026-03-01T10:20:30.456Z");

/** Packs parts the way the worker does and reads the ZIP back. */
async function roundTrip(parts: Part[]) {
  const zip = await archive.zip(parts.map(({ path, data }) => ({
    path, file: typeof data === "string" ? new Blob([data]) : data, lastModified: created.getTime(),
  })), "smaller");
  const { files, names } = await unzip(archive, zip.blob);
  expect(names).toEqual(parts.map((part) => part.path));
  expect(names[0]).toBe("[Content_Types].xml");
  return files;
}

/** A 1 x 1 PNG. */
const png: Picture = {
  data: new Blob([Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64")]),
  type: "png", width: 144, height: 72,
};
const jpeg: Picture = { data: new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])]), type: "jpeg", width: 612, height: 792 };

describe("XML text", () => {
  it("escapes markup and drops characters XML cannot hold", () => {
    expect(xmlText(`a < b & "c" > d`)).toBe("a &lt; b &amp; &quot;c&quot; &gt; d");
    expect(xmlText("one\u0001two\u000Bthree\uFFFE\uD800x")).toBe("onetwothreex");
    expect(xmlText("tab\tline\nemoji 😀 हिन्दी")).toBe("tab\tline\nemoji 😀 हिन्दी");
    expect(parseXml(`<a b="${xmlText('<&">')}">${xmlText("1 < 2 && 3")}</a>`).attributes.b).toBe('<&">');
  });

  it("converts units and names columns and sheets", () => {
    expect(emu(1)).toBe(12700);
    expect(twips(72)).toBe(1440);
    expect([0, 25, 26, 51, 701, 702, 16383].map(columnName)).toEqual(["A", "Z", "AA", "AZ", "ZZ", "AAA", "XFD"]);
    const taken = new Set<string>();
    expect(sheetName("Page 1", taken)).toBe("Page 1");
    expect(sheetName("page 1", taken)).toBe("page 1 2");
    expect(sheetName("a/b[c]:d*e?f\\g", taken)).toBe("a b c  d e f g");
    expect(sheetName("x".repeat(40), taken)).toBe("x".repeat(31));
    expect(sheetName("x".repeat(40), taken)).toBe("x".repeat(29) + " 2");
    expect(sheetName("''", taken)).toBe("Sheet");
  });

  it("the strict reader refuses XML that is not well formed", () => {
    for (const bad of ["<a>", "<a></b>", "<a b=c/>", '<a b="1" b="2"/>', "<a>&nope;</a>", "<a>x & y</a>", "<a/><b/>", "text"]) {
      expect(() => parseXml(bad), bad).toThrow();
    }
  });
});

describe("Word documents", () => {
  it("writes paragraphs, a heading, a table and a picture that read back the same, with Hindi intact", async () => {
    const parts = docx({
      title: "Notice <1>", created, pages: [
        { width: 612, height: 792, blocks: [
          { kind: "paragraph", text: "Fee notice", heading: 1 },
          { kind: "paragraph", text: "Pay by 5 <March> & keep the receipt.", bold: true },
          { kind: "paragraph", text: "Name:\tDate:", size: 9 },
          { kind: "table", rows: [["Item", "Amount"], ["Tuition", "1,23,456.78"], ["छात्रावास", ""]], widths: [300, 400], boldFirstRow: true },
          { kind: "picture", picture: png },
        ] },
        { width: 612, height: 792, blocks: [{ kind: "table", rows: [["Only a table"]], widths: [100] }] },
        { width: 612, height: 792, blocks: [{ kind: "paragraph", text: "भारत सरकार" }] },
      ],
    });
    const files = await roundTrip(parts);
    const { parsed, main } = checkPackage(files, "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml");
    expect(main).toBe("word/document.xml");
    const read = readDocx(files);
    expect(read.paragraphs).toEqual(["Fee notice", "Pay by 5 <March> & keep the receipt.", "Name:\tDate:", "", "", "भारत सरकार"]);
    expect(read.tables).toEqual([[["Item", "Amount"], ["Tuition", "1,23,456.78"], ["छात्रावास", ""]], [["Only a table"]]]);
    expect(read.pictures).toEqual(["word/media/image1.png"]);
    expect(files.get("word/media/image1.png")!.length).toBe((png.data as Blob).size);

    const document = parsed.get("word/document.xml")!;
    // The second and third pages start on a new page; the table is kept within the margins.
    expect(all(document, "w:pageBreakBefore").length).toBe(2);
    const grid = all(document, "w:gridCol").map((column) => Number(column.attributes["w:w"]));
    expect(grid.slice(0, 2).reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(twips(612 - 108) + 1);
    expect(all(document, "w:pStyle")[0].attributes["w:val"]).toBe("Heading1");
    expect(all(document, "w:tblStyle")[0].attributes["w:val"]).toBe("TableGrid");
    expect(all(parsed.get("word/styles.xml")!, "w:style").map((style) => style.attributes["w:styleId"]))
      .toEqual(expect.arrayContaining(["Normal", "Heading1", "Heading2", "TableGrid"]));
    // Every table cell holds a paragraph, as Word requires.
    for (const cell of all(document, "w:tc")) expect(all(cell, "w:p").length).toBeGreaterThan(0);
    expect(all(document, "wp:inline")[0].children.map((child) => typeof child !== "string" && child.name))
      .toEqual(["wp:extent", "wp:effectExtent", "wp:docPr", "wp:cNvGraphicFramePr", "a:graphic"]);
    expect(all(document, "w:sectPr").length).toBe(1);
    expect(all(parsed.get("docProps/core.xml")!, "dc:title")[0].children).toEqual(["Notice <1>"]);
    expect(all(parsed.get("docProps/core.xml")!, "dcterms:created")[0].children).toEqual(["2026-03-01T10:20:30Z"]);
  });

  it("keeps the page look: each page a picture in front of its words, in a section of its own size", async () => {
    const files = await roundTrip(docx({
      title: "Form", created, pages: [
        { width: 612, height: 792, look: jpeg, blocks: [{ kind: "paragraph", text: "Name of applicant" }] },
        { width: 842, height: 595, look: jpeg, blocks: [{ kind: "paragraph", text: "आवेदक का नाम" }] },
      ],
    }));
    const { parsed } = checkPackage(files, "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml");
    const document = parsed.get("word/document.xml")!;
    const anchors = all(document, "wp:anchor");
    expect(anchors.length).toBe(2);
    expect(anchors.every((anchor) => anchor.attributes.behindDoc === "0")).toBe(true);
    expect(all(anchors[1], "wp:extent")[0].attributes).toEqual({ cx: String(emu(842)), cy: String(emu(595)) });
    const sections = all(document, "w:sectPr");
    expect(sections.map((section) => all(section, "w:pgSz")[0].attributes)).toEqual([
      { "w:w": "12240", "w:h": "15840" }, { "w:w": "16840", "w:h": "11900", "w:orient": "landscape" },
    ]);
    expect(all(sections[0], "w:pgMar")[0].attributes["w:top"]).toBe("0");
    expect(readDocx(files).paragraphs.filter((text) => text)).toEqual(["Name of applicant", "आवेदक का नाम"]);
    expect(readDocx(files).pictures).toEqual(["word/media/image1.jpeg", "word/media/image2.jpeg"]);
  });

  it("writes a valid empty document", async () => {
    const files = await roundTrip(docx({ title: "", created, pages: [] }));
    checkPackage(files, "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml");
    expect(readDocx(files).paragraphs).toEqual([""]);
  });
});

describe("Excel workbooks", () => {
  it("writes sheets with text, numbers in their formats and bold rows that read back the same", async () => {
    const indian = "[>=10000000]##\\,##\\,##\\,##0.00;[>=100000]##\\,##\\,##0.00;##,##0.00";
    const files = await roundTrip(xlsx({
      title: "Statement", created, sheets: [
        { name: "Page 1", rows: [["Item", "Amount"], ["Rent", { value: 123456.78, format: indian }], [], ["=SUM(A1)", { value: 950 }], ["भारत", { value: 0.18, format: "0%" }]],
          widths: [20, 14], boldRows: [0] },
        { name: "Page 1", rows: [] },
        { name: "Page/3", rows: [[undefined, "B only", { value: Number.NaN }]] },
      ],
    }));
    const { parsed } = checkPackage(files, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml");
    const sheets = readXlsx(files);
    expect(sheets.map((sheet) => sheet.name)).toEqual(["Page 1", "Page 1 2", "Page 3"]);
    expect(sheets[0].rows).toEqual([
      ["Item", "Amount"],
      ["Rent", { value: 123456.78, format: indian }],
      [],
      ["=SUM(A1)", { value: 950 }],
      ["भारत", { value: 0.18, format: "0%" }],
    ]);
    // A formula-looking text is stored as text, never as a formula.
    expect(all(parsed.get("xl/worksheets/sheet1.xml")!, "f")).toEqual([]);
    expect(sheets[1].rows).toEqual([]);
    expect(sheets[2].rows).toEqual([[undefined, "B only"]]);
    const sheet1 = parsed.get("xl/worksheets/sheet1.xml")!;
    expect(all(sheet1, "dimension")[0].attributes.ref).toBe("A1:B5");
    expect(all(sheet1, "col").map((col) => col.attributes.width)).toEqual(["20", "14"]);
    // The header row is bold: its cells use a style with the bold font.
    const styles = parsed.get("xl/styles.xml")!;
    const xfs = all(all(styles, "cellXfs")[0], "xf");
    const headerStyle = Number(all(all(sheet1, "row")[0], "c")[0].attributes.s);
    expect(xfs[headerStyle].attributes.fontId).toBe("1");
    expect(all(styles, "numFmt").map((item) => item.attributes.formatCode)).toEqual([indian, "0%"]);
  });
});

describe("PowerPoint decks", () => {
  it("writes one slide per page with its picture in front of its words, and the master, layout and theme", async () => {
    const files = await roundTrip(pptx({
      title: "Talk", created, width: 960, height: 540, slides: [
        { picture: { ...jpeg, width: 417.5, height: 540 }, left: 271.25, top: 0, text: "Welcome\nभारत" },
        { picture: { ...jpeg, width: 417.5, height: 540 }, left: 271.25, top: 0, text: "" },
      ],
    }));
    const { parsed } = checkPackage(files, "application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml");
    const deck = readPptx(files);
    expect(deck.width).toBe(emu(960));
    expect(deck.height).toBe(emu(540));
    expect(deck.slides.map((slide) => slide.text)).toEqual(["Welcome\nभारत", ""]);
    expect(deck.slides.map((slide) => slide.pictures)).toEqual([["ppt/media/image1.jpeg"], ["ppt/media/image2.jpeg"]]);
    // The text box comes first, so the picture is drawn over it.
    expect(deck.slides[0].order).toEqual(["p:nvGrpSpPr", "p:grpSpPr", "p:sp", "p:pic"]);
    expect(deck.slides[1].order).toEqual(["p:nvGrpSpPr", "p:grpSpPr", "p:pic"]);
    expect(all(parsed.get("ppt/slides/slide1.xml")!, "p:cNvPr").find((item) => item.attributes.name === "Page 1")!.attributes.descr).toBe("Welcome भारत");
    expect(all(parsed.get("ppt/theme/theme1.xml")!, "a:fillStyleLst")[0].children.length).toBe(3);
    expect(all(parsed.get("ppt/slideMasters/slideMaster1.xml")!, "p:sldLayoutId").length).toBe(1);
  });

  it("keeps slide sizes within PowerPoint's limits", async () => {
    const files = await roundTrip(pptx({ title: "", created, width: 10, height: 99999, slides: [] }));
    checkPackage(files, "application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml");
    const deck = readPptx(files);
    expect([deck.width, deck.height]).toEqual([emu(72), emu(4032)]);
    expect(deck.slides).toEqual([]);
  });

  it("names the download types", () => {
    expect(officeTypes.docx).toMatch(/wordprocessingml\.document$/);
    expect(officeTypes.xlsx).toMatch(/spreadsheetml\.sheet$/);
    expect(officeTypes.pptx).toMatch(/presentationml\.presentation$/);
  });
});
