import { describe, it, expect } from "vitest";
import { cleanTable, filterRows, readAs, sortRows, writeAs } from "../../apps/web/src/lib/table-files";
import { toPixels } from "../../apps/web/src/lib/form-presets";

describe("cleaning a table", () => {
  const rows = [["Name", " City ", "", "Paid"], ["Asha", "Pune", "", "10"], ["", "", "", ""], [" Asha", "Pune ", "", "10"], ["Ravi", "Delhi", "", "9"]];
  it("does only what is asked, in a sensible order, and counts it", () => {
    expect(cleanTable(rows, {}).rows).toEqual(rows);
    const all = cleanTable(rows, { trim: true, emptyRows: true, emptyColumns: true, duplicates: true });
    expect(all.rows).toEqual([["Name", "City", "Paid"], ["Asha", "Pune", "10"], ["Ravi", "Delhi", "9"]]);
    expect(all).toMatchObject({ removedRows: 2, removedColumns: 1 });
    expect(cleanTable([["A", "B"], ["1"]], { emptyColumns: true }).rows).toEqual([["A"], ["1"]].map((row, i) => i ? row : ["A", "B"]));
  });
  it("never removes the heading row or changes the rows it was given", () => {
    const copy = JSON.stringify(rows); cleanTable(rows, { trim: true, duplicates: true, emptyRows: true });
    expect(JSON.stringify(rows)).toBe(copy);
    expect(cleanTable([["x"], ["x"], ["x"]], { duplicates: true }).rows).toEqual([["x"], ["x"]]);
  });
});

describe("sorting and finding", () => {
  const body = [["b", "10"], ["A", "9"], ["c", "1,25,000"], ["d", ""], ["a", "₹80.5"]];
  it("sorts numbers as numbers, Indian commas and rupee signs too, with empty cells last both ways", () => {
    expect(sortRows(body, 1, false).map((row) => row[0])).toEqual(["A", "b", "a", "c", "d"]);
    expect(sortRows(body, 1, true).map((row) => row[0])).toEqual(["c", "a", "b", "A", "d"]);
    expect(sortRows(body, 0, false).map((row) => row[0].toLowerCase())).toEqual(["a", "a", "b", "c", "d"]);
    expect(body[0][0]).toBe("b");
  });
  it("finds words in any column, ignoring capitals", () => { expect(filterRows(body, "A").map((row) => row[0])).toEqual(["A", "a"]); expect(filterRows(body, " ")).toHaveLength(5); });
});

describe("text encodings", () => {
  it("reads UTF-8, UTF-16 with a mark, and older Windows text, and says which", () => {
    expect(readAs(new TextEncoder().encode("नमस्ते"))).toMatchObject({ text: "नमस्ते", encoding: "utf-8" });
    expect(readAs(Uint8Array.from([0xef, 0xbb, 0xbf, 0x61]))).toMatchObject({ text: "a", encoding: "utf-8" });
    expect(readAs(Uint8Array.from([0xff, 0xfe, 0x28, 0x09]))).toMatchObject({ text: "न", encoding: "utf-16le" });
    expect(readAs(Uint8Array.from([0xfe, 0xff, 0x09, 0x28]))).toMatchObject({ text: "न", encoding: "utf-16be" });
    expect(readAs(Uint8Array.from([0x63, 0x61, 0x66, 0xe9]))).toMatchObject({ text: "café", encoding: "windows-1252", guessed: true });
    expect(readAs(Uint8Array.from([0x63, 0xe9]), "windows-1251").text).toBe("cй");
  });
  it("writes what it promises, and reading it back gives the same text", () => {
    expect([...writeAs("aन", "utf-8")]).toEqual([0x61, 0xe0, 0xa4, 0xa8]);
    expect([...writeAs("a", "utf-8-bom")]).toEqual([0xef, 0xbb, 0xbf, 0x61]);
    expect([...writeAs("न", "utf-16le")]).toEqual([0xff, 0xfe, 0x28, 0x09]);
    for (const kind of ["utf-8", "utf-8-bom", "utf-16le"] as const) expect(readAs(writeAs("नमस्ते 😀\r\nabc", kind)).text).toBe("नमस्ते 😀\r\nabc");
  });
});

describe("sizes from a notice", () => {
  it("turns cm, mm and inches into pixels at a DPI", () => {
    expect(toPixels(3.5, "cm", 200)).toBe(276); expect(toPixels(35, "mm", 300)).toBe(413); expect(toPixels(2, "inch", 300)).toBe(600);
    for (const bad of [[0, "cm", 200], [NaN, "mm", 200], [5, "cm", 0]] as const) expect(() => toPixels(...bad)).toThrow();
  });
});
