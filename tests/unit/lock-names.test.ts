import { describe, it, expect } from "vitest";
import { safeFileName } from "../../apps/web/src/lib/crypto-stream";

describe("safeFileName for unlocked files", () => {
  it("removes folders, control and direction characters", () => {
    expect(safeFileName("..\\..\\Windows\\evil.exe")).not.toMatch(/[\\/]/);
    expect(safeFileName("invoice\u202Efdp.exe")).not.toContain("\u202E");
    expect(safeFileName("a\u061Cb\u2028c\u2029d.txt")).toBe("a_b_c_d.txt");
  });
  it("guards Windows reserved names, including superscript digits and spaces before the dot", () => {
    for (const n of ["CON.txt", "con", "COM1.log", "LPT\u00b9.txt", "CON .txt", "nul"]) expect(safeFileName(n).startsWith("_")).toBe(true);
    expect(safeFileName("console.txt")).toBe("console.txt");
  });
  it("falls back when nothing is left", () => {
    expect(safeFileName("...")).toBe("unlocked-file");
  });
});
