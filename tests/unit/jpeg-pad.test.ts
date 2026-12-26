import { describe, it, expect } from "vitest";
import { padJpegToMinBytes } from "../../apps/web/src/lib/jpeg-pad";

// padJpegToMinBytes(jpeg, minBytes): if the JPEG is smaller than minBytes, insert comment
// (COM, FF FE) segments right after SOI so the file reaches minBytes exactly. The picture is
// unchanged; forms that demand e.g. "20–50 KB" accept it. Larger files are returned as-is.
const tinyJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9]);

describe("padJpegToMinBytes", () => {
  it("pads to exactly the minimum", () => {
    const out = padJpegToMinBytes(tinyJpeg, 20 * 1024);
    expect(out.length).toBe(20 * 1024);
    expect([out[0], out[1], out[2], out[3]]).toEqual([0xff, 0xd8, 0xff, 0xfe]);
    expect([out[out.length - 2], out[out.length - 1]]).toEqual([0xff, 0xd9]);
  });
  it("splits padding larger than one segment (max 65533 bytes of data each)", () => {
    const out = padJpegToMinBytes(tinyJpeg, 200 * 1024);
    expect(out.length).toBe(200 * 1024);
    // walk the segments: every marker length must be valid
    let i = 2, coms = 0;
    while (out[i] === 0xff && out[i + 1] === 0xfe) { const len = (out[i + 2] << 8) | out[i + 3]; expect(len).toBeLessThanOrEqual(65535); expect(len).toBeGreaterThanOrEqual(2); i += 2 + len; coms++; }
    expect(coms).toBeGreaterThan(1);
    expect([out[i], out[i + 1]]).toEqual([0xff, 0xe0]); // original data follows untouched
  });
  it("returns the input untouched when already big enough", () => {
    expect(padJpegToMinBytes(tinyJpeg, 10)).toBe(tinyJpeg);
  });
  it("handles a gap smaller than a segment header (needs at least 4 bytes)", () => {
    const out = padJpegToMinBytes(tinyJpeg, tinyJpeg.length + 2);
    expect(out.length).toBeGreaterThanOrEqual(tinyJpeg.length + 2);
    expect(out.length).toBeLessThanOrEqual(tinyJpeg.length + 4);
  });
  it("refuses non-JPEG input", () => {
    expect(() => padJpegToMinBytes(new Uint8Array([1, 2, 3]), 100)).toThrow();
  });
});
