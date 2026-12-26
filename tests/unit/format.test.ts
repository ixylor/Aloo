import { describe, it, expect } from "vitest";
import { formatBytes, parseSize } from "../../apps/web/src/lib/format";

describe("formatBytes / parseSize (1 KB = 1024 bytes, like Windows and most forms)", () => {
  it("formats", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(999)).toBe("999 B");
    expect(formatBytes(51200)).toBe("50 KB");
    expect(formatBytes(1572864)).toBe("1.5 MB");
    expect(formatBytes(3 * 1024 ** 3)).toBe("3 GB");
  });
  it("parses what people type", () => {
    expect(parseSize("50kb")).toBe(51200);
    expect(parseSize(" 50 KB ")).toBe(51200);
    expect(parseSize("1.5 mb")).toBe(1572864);
    expect(parseSize("200")).toBe(200);
    expect(parseSize("20k")).toBe(20480);
    expect(parseSize("abc")).toBeNull();
    expect(parseSize("-5kb")).toBeNull();
    expect(parseSize("")).toBeNull();
  });
});
