import { describe, it, expect } from "vitest";
import { downloadNames, sizeChange, treeRows, zipFileName } from "../../apps/web/src/lib/zip";

describe("zip page helpers", () => {
  it("shows a folder tree with folders first, each folder once, sizes added up", () => {
    const rows = treeRows([
      { index: 0, name: "b.txt", size: 1, directory: false },
      { index: 1, name: "docs/z.txt", size: 10, directory: false },
      { index: 2, name: "docs/a/deep.txt", size: 5, directory: false },
      { index: 3, name: "docs", size: 0, directory: true },
      { index: 4, name: "empty", size: 0, directory: true },
    ]);
    expect(rows.map((row) => `${"  ".repeat(row.depth)}${row.label}${row.folder ? "/" : ""}`)).toEqual([
      "docs/", "  a/", "    deep.txt", "  z.txt", "empty/", "b.txt",
    ]);
    expect(rows[0]).toMatchObject({ folder: true, index: 3, size: 15 });
    expect(rows[1]).toMatchObject({ folder: true, index: undefined, size: 5 });
    expect(rows[2]).toMatchObject({ folder: false, index: 2, path: "docs/a/deep.txt" });
  });

  it("sorts numbers in names naturally", () => {
    const rows = treeRows(["10.txt", "2.txt", "1.txt"].map((name, index) => ({ index, name, size: 0, directory: false })));
    expect(rows.map((row) => row.label)).toEqual(["1.txt", "2.txt", "10.txt"]);
  });

  it("names downloads without folders unless two files share a name", () => {
    expect(downloadNames(["a/report.pdf", "b/report.pdf", "notes.txt", "x/Notes.TXT"]))
      .toEqual(["a_report.pdf", "b_report.pdf", "notes.txt", "x_Notes.TXT"]);
    expect(downloadNames(["one/photo.jpg"])).toEqual(["photo.jpg"]);
    expect(downloadNames(["a_b.txt", "a/b.txt", "c/b.txt"])).toEqual(["a_b.txt", "a_b (2).txt", "c_b.txt"]);
  });

  it("names the ZIP after its folder or single file", () => {
    expect(zipFileName(["Holiday/a.jpg", "Holiday/sub/b.jpg"])).toBe("Holiday.zip");
    expect(zipFileName(["report.final.pdf"])).toBe("report.final.zip");
    expect(zipFileName(["a.txt", "b.txt"])).toBe("files.zip");
    expect(zipFileName(["x/a.txt", "y/b.txt"])).toBe("files.zip");
    expect(zipFileName([])).toBe("files.zip");
  });

  it("describes the size change honestly", () => {
    expect(sizeChange(1000, 370)).toBe("63% smaller");
    expect(sizeChange(1000, 1004)).toBe("about the same size");
    expect(sizeChange(1000, 1200)).toBe("20% bigger");
    expect(sizeChange(0, 22)).toBe("");
  });
});
