import { describe, it, expect } from "vitest";
import { bytesText, excerptCells, excerptStart, hexOffset, sizeNote, verdict } from "../../apps/web/src/lib/compare-files";

describe("compare files: plain words", () => {
  it("says when the files are identical", () => {
    expect(verdict({ firstSize: 11, secondSize: 11, firstDiff: -1, diffCount: 0 })).toBe("The files are identical.");
    expect(sizeNote({ firstSize: 11, secondSize: 11 })).toBe("Both files are 11 bytes.");
    expect(sizeNote({ firstSize: 1, secondSize: 1 })).toBe("Both files are 1 byte.");
  });

  it("gives the first difference in decimal and hex, and the count", () => {
    expect(verdict({ firstSize: 11, secondSize: 11, firstDiff: 7, diffCount: 1 }))
      .toBe("The files differ: first difference at byte 7 (0x7). 1 byte differs.");
    expect(verdict({ firstSize: 5000, secondSize: 5000, firstDiff: 4095, diffCount: 1234 }))
      .toBe("The files differ: first difference at byte 4,095 (0xFFF). 1,234 bytes differ.");
  });

  it("leaves the count out when counting stopped early", () => {
    expect(verdict({ firstSize: 20, secondSize: 20, firstDiff: 3, diffCount: null }))
      .toBe("The files differ: first difference at byte 3 (0x3).");
  });

  it("says where the shorter file ends and which file is bigger", () => {
    expect(verdict({ firstSize: 11, secondSize: 14, firstDiff: 11, diffCount: 3 }))
      .toBe("The files differ: first difference at byte 11 (0xB), where the first file ends. 3 bytes differ.");
    expect(verdict({ firstSize: 9, secondSize: 0, firstDiff: 0, diffCount: 9 }))
      .toBe("The files differ: first difference at byte 0 (0x0), where the second file ends. 9 bytes differ.");
    expect(sizeNote({ firstSize: 11, secondSize: 14 }))
      .toBe("First file: 11 bytes. Second file: 14 bytes. The second file is bigger by 3 bytes.");
    expect(sizeNote({ firstSize: 2048, secondSize: 2047 }))
      .toBe("First file: 2,048 bytes. Second file: 2,047 bytes. The first file is bigger by 1 byte.");
  });

  it("formats numbers", () => {
    expect(bytesText(0)).toBe("0 bytes");
    expect(bytesText(8388608)).toBe("8,388,608 bytes");
    expect(hexOffset(255)).toBe("0xFF");
    expect(excerptStart(3)).toBe(0);
    expect(excerptStart(100)).toBe(92);
  });

  it("marks the differing bytes in the excerpt, and bytes one file does not have", () => {
    const [first, second] = excerptCells({
      start: 0,
      first: new TextEncoder().encode("hello world"),
      second: new TextEncoder().encode("hello wOrld!!"),
    });
    expect(first).toHaveLength(13);
    expect(first.filter((cell) => cell.differs).map((cell) => cell.text)).toEqual(["6f", "--", "--"]);
    expect(second.filter((cell) => cell.differs).map((cell) => cell.text)).toEqual(["4f", "21", "21"]);
    expect(first[0]).toEqual({ text: "68", differs: false });
  });
});
