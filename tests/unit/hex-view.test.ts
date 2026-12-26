import { describe, it, expect } from "vitest";
import { PageCache, offsetText, pageBytes, parseOffset, rowCount, rowText } from "../../apps/web/src/lib/hex-view";

describe("hex view helpers", () => {
  it("reads offsets in hex, with or without 0x", () => {
    expect(parseOffset("1a2b")).toBe(0x1a2b);
    expect(parseOffset(" 0x1A2B ")).toBe(0x1a2b);
    expect(parseOffset("0X0")).toBe(0);
    expect(parseOffset("300000")).toBe(3 * 1024 * 1024);
    for (const bad of ["", "0x", "12g", "-1", "1 2", "1.5", "ffffffffffffffffff"]) expect(parseOffset(bad), bad).toBeNull();
  });

  it("pads offsets to 8 digits and grows past 4 GB", () => {
    expect(offsetText(0)).toBe("00000000");
    expect(offsetText(0x1a2b0)).toBe("0001a2b0");
    expect(offsetText(0x123456780)).toBe("123456780");
  });

  it("formats a row as hex with a gap after 8 bytes and printable text", () => {
    const row = rowText(new Uint8Array(Buffer.from("Hello, Alloo!\x00\x01\x02\xff", "latin1")));
    expect(row.hex).toBe("48 65 6c 6c 6f 2c 20 41  6c 6c 6f 6f 21 00 01 02");
    expect(row.text).toBe("Hello, Alloo!...");
    const short = rowText(new Uint8Array([0x7e, 0x7f, 0x20]));
    expect(short.hex).toBe("7e 7f 20");
    expect(short.text).toBe("~. ");
    expect(rowText(new Uint8Array(0))).toEqual({ hex: "", text: "" });
  });

  it("counts rows", () => {
    expect(rowCount(0)).toBe(0);
    expect(rowCount(1)).toBe(1);
    expect(rowCount(16)).toBe(1);
    expect(rowCount(17)).toBe(2);
  });

  it("reads only the 64 KB pieces asked for and keeps a few", async () => {
    const data = new Uint8Array(5 * pageBytes + 10).map((_, i) => i & 255);
    const blob = new Blob([data]);
    const sliced: number[] = [];
    const watched = { size: blob.size, slice: (a: number, b: number) => { sliced.push(a); return blob.slice(a, b); } } as unknown as Blob;
    const cache = new PageCache(watched, 2);
    expect(cache.bytes(0, 16)).toBeNull();
    expect(PageCache.pagesFor(pageBytes - 8, pageBytes + 8)).toEqual([0, 1]);
    await Promise.all([cache.load(0), cache.load(1), cache.load(1)]);
    expect(sliced).toEqual([0, pageBytes]);
    expect(Array.from(cache.bytes(pageBytes - 8, pageBytes + 8)!)).toEqual(Array.from(data.subarray(pageBytes - 8, pageBytes + 8)));
    await cache.load(5);
    expect(cache.size).toBe(2);
    expect(cache.bytes(0, 16)).toBeNull();
    expect(Array.from(cache.bytes(5 * pageBytes, 5 * pageBytes + 100)!)).toEqual(Array.from(data.subarray(5 * pageBytes)));
    expect(cache.bytes(blob.size, blob.size + 16)!.length).toBe(0);
  });
});
