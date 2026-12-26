import { describe, it, expect } from "vitest";
import { padJpegToMinBytes, setJpegDpi } from "../../apps/web/src/lib/jpeg-pad";
import { formByteRange } from "../../apps/web/src/lib/form-presets";

// padJpegToMinBytes(jpeg, minBytes): if smaller than minBytes, insert comment (COM, FF FE)
// segments so the file reaches minBytes exactly. The JFIF APP0 header stays FIRST (portals check
// for FF D8 FF E0), so padding goes right after APP0 when present, else right after SOI.
const app0 = [0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0];
const tinyJpeg = new Uint8Array([0xff, 0xd8, ...app0, 0xff, 0xd9]);
const noApp0 = new Uint8Array([0xff, 0xd8, 0xff, 0xdb, 0, 3, 0, 0xff, 0xd9]);

describe("padJpegToMinBytes", () => {
  it("pads to exactly the minimum and keeps JFIF first", () => {
    const out = padJpegToMinBytes(tinyJpeg, 20 * 1024);
    expect(out.length).toBe(20 * 1024);
    expect([...out.subarray(0, 4)]).toEqual([0xff, 0xd8, 0xff, 0xe0]);
    expect(new TextDecoder().decode(out.subarray(6, 10))).toBe("JFIF");
    expect([out[20], out[21]]).toEqual([0xff, 0xfe]); // padding right after APP0
    expect([out[out.length - 2], out[out.length - 1]]).toEqual([0xff, 0xd9]);
  });
  it("without APP0, pads right after SOI", () => {
    const out = padJpegToMinBytes(noApp0, 4096);
    expect(out.length).toBe(4096);
    expect([...out.subarray(0, 4)]).toEqual([0xff, 0xd8, 0xff, 0xfe]);
  });
  it("splits padding larger than one segment (max 65533 bytes of data each)", () => {
    const out = padJpegToMinBytes(tinyJpeg, 200 * 1024);
    expect(out.length).toBe(200 * 1024);
    let i = 20, coms = 0;
    while (out[i] === 0xff && out[i + 1] === 0xfe) { const len = (out[i + 2] << 8) | out[i + 3]; expect(len).toBeLessThanOrEqual(65535); expect(len).toBeGreaterThanOrEqual(2); i += 2 + len; coms++; }
    expect(coms).toBeGreaterThan(1);
    expect([out[i], out[i + 1]]).toEqual([0xff, 0xd9]); // rest of the original follows untouched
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

describe("setJpegDpi", () => {
  it("writes the DPI into an existing JFIF header (units = dots per inch)", () => {
    const out = setJpegDpi(tinyJpeg, 300);
    expect(out.length).toBe(tinyJpeg.length);
    expect(out[13]).toBe(1); // units
    expect((out[14] << 8) | out[15]).toBe(300);
    expect((out[16] << 8) | out[17]).toBe(300);
  });
  it("adds a JFIF header when there is none", () => {
    const out = setJpegDpi(noApp0, 300);
    expect([...out.subarray(0, 4)]).toEqual([0xff, 0xd8, 0xff, 0xe0]);
    expect((out[14] << 8) | out[15]).toBe(300);
    expect(out.length).toBe(noApp0.length + 18);
  });
});

describe("formByteRange: strict reading of KB limits", () => {
  it("minimum uses 1024 (bigger), maximum uses 1000 (smaller), so any portal accepts", () => {
    expect(formByteRange(20, 50)).toEqual({ minBytes: 20 * 1024, maxBytes: 50 * 1000 });
    expect(formByteRange(0, 29)).toEqual({ minBytes: 0, maxBytes: 29000 });
  });
});
