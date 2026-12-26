import { describe, it, expect } from "vitest";
import { sizeNote } from "../../apps/web/src/lib/convert-note";

describe("convert image size note", () => {
  it("says nothing when the new file is the same size or smaller", () => {
    expect(sizeNote(300 * 1024, 200 * 1024, "png")).toBe("");
    expect(sizeNote(1000, 1000, "jpg")).toBe("");
  });
  it("explains a larger PNG in plain words", () => {
    expect(sizeNote(300 * 1024, 2.1 * 1024 * 1024, "png"))
      .toBe("Larger than the original (300 KB → 2.1 MB). PNG keeps every detail, so it is often bigger.");
  });
  it("explains a larger file in other formats too", () => {
    expect(sizeNote(1024, 2048, "webp")).toMatch(/^Larger than the original \(1 KB → 2 KB\)\. /);
  });
});
