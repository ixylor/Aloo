import { describe, it, expect } from "vitest";
import {
  hasOwnText, isOcrLanguage, ocrFileName, ocrLanguages, pagesText, textLayerContent, toGray, type LayerWord,
} from "../../apps/web/src/lib/ocr";
import { downloadBytes, downloadNotice, ocrCache } from "../../apps/web/src/lib/ocr-download";

const word = (text: string, left: number, top: number, right: number, bottom: number, line = 0): LayerWord =>
  ({ text, left, top, right, bottom, line, baseline: { x1: left, y1: bottom - 10, x2: right, y2: bottom - 10 } });

describe("OCR helpers", () => {
  it("turns RGBA into gray, with white and black kept exact and see-through pixels as paper", () => {
    const rgba = new Uint8Array([255, 255, 255, 255, 0, 0, 0, 255, 255, 0, 0, 255, 0, 0, 0, 0]);
    expect(Array.from(toGray(rgba, 4, 1))).toEqual([255, 0, 76, 255]);
    expect(() => toGray(rgba, 5, 1)).toThrow(RangeError);
  });

  it("knows the three language choices", () => {
    expect(Object.keys(ocrLanguages)).toEqual(["eng", "hin", "eng+hin"]);
    expect(ocrLanguages["eng+hin"].files).toEqual(["eng", "hin"]);
    expect(isOcrLanguage("hin")).toBe(true);
    expect(isOcrLanguage("toString")).toBe(false);
    expect(isOcrLanguage("fra")).toBe(false);
  });

  it("writes invisible text: one text object a line, each word stretched to its box, UTF-16 codes", () => {
    const content = new TextDecoder().decode(textLayerContent([
      word("world", 160, 100, 260, 140),
      word("Hello", 100, 100, 150, 140),
      word("भारत", 100, 200, 180, 240, 1),
    ], 1000, 1000));
    const lines = content.split("\n");
    expect(lines[0]).toBe("BT 3 Tr");
    // "Hello " (6 codes) spans to the next word: 60 units at size 30 (baseline 130 - top 100).
    expect(lines[1]).toBe("/AllooText 30 Tf 66.67 Tz 1 0 0 1 100 870 Tm <00480065006C006C006F0020> Tj");
    expect(lines[2]).toBe("/AllooText 30 Tf 133.33 Tz 1 0 0 1 160 870 Tm <0077006F0072006C0064> Tj");
    expect(lines[3]).toBe("ET");
    expect(lines[5]).toMatch(/ <092D093E09300924> Tj$/);
    expect(content).toMatch(/^[\x20-\x7e\n]*$/);
  });

  it("leaves out empty words and boxes outside the picture", () => {
    const content = new TextDecoder().decode(textLayerContent([
      word(" ", 10, 10, 20, 20), word("out", 900, 10, 1100, 30), word("flat", 10, 10, 10, 30),
    ], 1000, 1000));
    expect(content).toBe("");
  });

  it("tells pages with their own text from pictures, and joins page texts", () => {
    expect(hasOwnText([{ text: "  " }, { text: "-" }])).toBe(false);
    expect(hasOwnText([{ text: "भारत" }])).toBe(true);
    expect(hasOwnText([{ text: "2024" }])).toBe(true);
    expect(pagesText(["one\n\n", "", "two\n"])).toBe("one\n\ntwo\n");
    expect(pagesText(["", " \n"])).toBe("");
  });

  it("names files and states the download size before anything is fetched", () => {
    expect(ocrFileName("scan.pdf", "pdf")).toBe("scan (searchable).pdf");
    expect(ocrFileName("photo.final.jpg", "txt")).toBe("photo.final.txt");
    expect(ocrFileName(".pdf", "txt")).toBe("text.txt");
    expect(ocrCache).toMatch(/^alloo-ocr-tessdata-fast-[0-9a-f]{12}$/);
    expect(downloadBytes("eng+hin")).toBeGreaterThan(downloadBytes("eng"));
    expect(downloadBytes("eng")).toBeGreaterThan(1_500_000);
    expect(downloadNotice("hin")).toMatch(/^The first time, reading Hindi text downloads about \d+(\.\d)? MB\. After that it works offline\.$/);
  });
});
