import { describe, it, expect } from "vitest";
import { makeIco } from "../../apps/web/src/lib/ico";

const png = (size: number, length: number) => { const bytes = new Uint8Array(length).fill(size % 251); bytes.set([0x89, 0x50, 0x4e, 0x47]); return bytes; };

describe("favicon.ico", () => {
  it("lists each picture with its size, length and place, and keeps the PNGs unchanged", () => {
    const pictures = [{ size: 16, png: png(16, 90) }, { size: 32, png: png(32, 200) }, { size: 48, png: png(48, 333) }];
    const ico = makeIco(pictures), view = new DataView(ico.buffer, ico.byteOffset, ico.byteLength);
    expect([view.getUint16(0, true), view.getUint16(2, true), view.getUint16(4, true)]).toEqual([0, 1, 3]);
    let end = 6 + 3 * 16;
    for (const [i, { size, png }] of pictures.entries()) {
      const at = 6 + i * 16;
      expect([ico[at], ico[at + 1], ico[at + 2], ico[at + 3]]).toEqual([size, size, 0, 0]);
      expect([view.getUint16(at + 4, true), view.getUint16(at + 6, true)]).toEqual([1, 32]);
      expect([view.getUint32(at + 8, true), view.getUint32(at + 12, true)]).toEqual([png.length, end]);
      expect(ico.slice(end, end + png.length)).toEqual(png);
      end += png.length;
    }
    expect(ico.length).toBe(end);
  });

  it("writes 256 as 0, as the format asks, and refuses anything it can't hold", () => {
    expect([...makeIco([{ size: 256, png: png(1, 50) }]).slice(6, 8)]).toEqual([0, 0]);
    expect(() => makeIco([])).toThrow();
    for (const size of [0, 257, 1.5, NaN]) expect(() => makeIco([{ size, png: png(1, 50) }])).toThrow();
    expect(() => makeIco([{ size: 16, png: new Uint8Array([1, 2, 3]) }])).toThrow();
  });
});
