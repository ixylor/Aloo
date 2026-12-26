import { describe, it, expect, beforeAll } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { createPdfEngine, maxPages, pdfStatus, PdfError, type JpegInfo, type PdfEngine } from "../../engines/pdf/js/pdf";
import { createJpegEngine } from "../../engines/image/js/jpeg";
import { maxImages, moveItem, pageLayout, pdfFileName, type PageOptions } from "../../apps/web/src/lib/pdf-layout";

const WASM = "engines/pdf/build/pdf.wasm";
let engine: PdfEngine;
let jpeg: Awaited<ReturnType<typeof createJpegEngine>>;

beforeAll(async () => {
  expect(existsSync(WASM), "run `pnpm build:wasm` first").toBe(true);
  engine = await createPdfEngine(readFileSync(WASM));
  jpeg = await createJpegEngine(readFileSync("engines/image/build/image.wasm"));
});

function picture(width: number, height: number, seed = 1) {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    rgba[i * 4] = (i * seed) & 255;
    rgba[i * 4 + 1] = (i >> 3) & 255;
    rgba[i * 4 + 2] = 200;
    rgba[i * 4 + 3] = 255;
  }
  return jpeg.encode(rgba, width, height, 80);
}

/** Puts an APP1 Exif segment with an orientation tag right after the start of image. */
function withOrientation(image: Uint8Array, orientation: number) {
  const tiff = [0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0];
  const body = [...new TextEncoder().encode("Exif"), 0, 0, ...tiff];
  const segment = [0xff, 0xe1, (body.length + 2) >> 8, (body.length + 2) & 255, ...body];
  return new Uint8Array([...image.subarray(0, 2), ...segment, ...image.subarray(2)]);
}

/** Puts `count` bytes of comment segments ahead of the rest of the header. */
function withPadding(image: Uint8Array, count: number) {
  const parts: number[] = [];
  for (let left = count; left > 0; left -= 65000) {
    const size = Math.min(65000, left);
    parts.push(0xff, 0xfe, (size + 2) >> 8, (size + 2) & 255, ...new Uint8Array(size).fill(0x20));
  }
  return new Uint8Array([...image.subarray(0, 2), ...parts, ...image.subarray(2)]);
}

const bytesOf = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());
const info = (value: JpegInfo | number) => {
  if (typeof value === "number") throw new Error(`status ${value}`);
  return value;
};
const a4: PageOptions = { size: "a4", turn: "auto", margin: "small" };

/**
 * A small PDF structure reader written for these tests: follows startxref to the
 * cross-reference table, checks every offset, and reads objects and streams.
 */
function readPdf(bytes: Uint8Array) {
  const text = Buffer.from(bytes).toString("latin1");
  expect(text.startsWith("%PDF-1.7\n")).toBe(true);
  expect(text.endsWith("%%EOF\n")).toBe(true);
  const startxref = /startxref\n(\d+)\n%%EOF\n$/.exec(text);
  expect(startxref).not.toBeNull();
  const xref = Number(startxref![1]);
  expect(text.slice(xref, xref + 5)).toBe("xref\n");
  const head = /^xref\n0 (\d+)\n/.exec(text.slice(xref))!;
  const size = Number(head[1]);
  const table = xref + head[0].length;
  expect(text.slice(table, table + 20)).toBe("0000000000 65535 f \n");
  const offsets = new Map<number, number>();
  for (let n = 1; n < size; n++) {
    const entry = text.slice(table + n * 20, table + n * 20 + 20);
    expect(entry).toMatch(/^\d{10} 00000 n \n$/);
    const offset = Number(entry.slice(0, 10));
    expect(text.slice(offset, offset + `${n} 0 obj\n`.length), `object ${n}`).toBe(`${n} 0 obj\n`);
    offsets.set(n, offset);
  }
  const trailer = text.slice(table + size * 20);
  expect(trailer.startsWith("trailer\n")).toBe(true);
  expect(trailer).toContain(`/Size ${size}`);
  const ref = (source: string, key: string) => Number(new RegExp(`/${key} (\\d+) 0 R`).exec(source)![1]);

  function object(n: number) {
    const start = offsets.get(n)!;
    const body = start + `${n} 0 obj\n`.length;
    const end = text.indexOf("\nendobj\n", body);
    const content = text.slice(body, end);
    const marker = content.indexOf(">>\nstream\n");
    if (marker < 0) return { dict: content, stream: undefined };
    const dict = content.slice(0, marker + 2);
    const length = Number(/\/Length (\d+)/.exec(dict)![1]);
    const from = body + marker + ">>\nstream\n".length;
    // The declared length must land exactly on the end of the stream.
    expect(text.slice(from + length, from + length + "\nendstream\nendobj\n".length)).toBe("\nendstream\nendobj\n");
    return { dict, stream: bytes.subarray(from, from + length) };
  }

  const catalog = object(ref(trailer, "Root")).dict;
  expect(catalog).toContain("/Type/Catalog");
  expect(object(ref(trailer, "Info")).dict).toBe("<</Producer(Alloo)>>");
  const tree = object(ref(catalog, "Pages")).dict;
  expect(tree).toContain("/Type/Pages");
  const kids = [.../\/Kids\[([^\]]*)\]/.exec(tree)![1].matchAll(/(\d+) 0 R/g)].map((m) => Number(m[1]));
  const count = Number(/\/Count (\d+)/.exec(tree)![1]);
  expect(kids.length).toBe(count);
  const pages = kids.map((kid) => {
    const page = object(kid).dict;
    expect(page).toContain("/Type/Page/");
    const box = /\/MediaBox\[0 0 ([\d.]+) ([\d.]+)\]/.exec(page)!;
    const image = object(ref(page, "Im0"));
    const contents = object(ref(page, "Contents"));
    return {
      width: Number(box[1]), height: Number(box[2]),
      image: image.stream!, imageDict: image.dict,
      commands: Buffer.from(contents.stream!).toString("latin1"),
    };
  });
  return { size, count, pages };
}

describe("PDF engine: JPEG headers", () => {
  it("reads size and colour of a real JPEG", () => {
    const found = info(engine.jpegInfo(picture(64, 48)));
    expect(found).toMatchObject({ width: 64, height: 48, components: 3, adobe: false, orientation: 1 });
    expect(found.header).toBeGreaterThan(100);
  });

  it("reads the Exif orientation", () => {
    expect(info(engine.jpegInfo(withOrientation(picture(32, 16), 6))).orientation).toBe(6);
    expect(info(engine.jpegInfo(withOrientation(picture(32, 16), 0))).orientation).toBe(1);
  });

  it("reads past 64 KB only when the header is longer", async () => {
    const long = withPadding(picture(16, 16), 100_000);
    expect(engine.jpegInfo(long.subarray(0, 64 * 1024))).toBe(pdfStatus.more);
    expect(info(await engine.readJpeg(new Blob([long]))).width).toBe(16);
    expect(await engine.readJpeg(new Blob([long.subarray(0, 90_000)]))).toBe(pdfStatus.damaged);
    expect(await engine.readJpeg(new Blob([long.subarray(0, 1000)]))).toBe(pdfStatus.damaged);
  });

  it("refuses what isn't a usable JPEG", async () => {
    expect(engine.jpegInfo(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]))).toBe(pdfStatus.notJpeg);
    expect(await engine.readJpeg(new Blob([]))).toBe(pdfStatus.damaged);
    const twelveBit = picture(8, 8);
    const sof = twelveBit.findIndex((byte, i) => byte === 0xff && (twelveBit[i + 1] === 0xc0 || twelveBit[i + 1] === 0xc2));
    twelveBit[sof + 4] = 12;
    expect(engine.jpegInfo(twelveBit)).toBe(pdfStatus.unsupported);
    let state = 99;
    for (let i = 0; i < 300; i++) {
      const noise = new Uint8Array(200).map((_, j) => (j * 131 + i * 17) & 255);
      noise.set([0xff, 0xd8, 0xff]);
      state = engine.jpegInfo(noise) as number;
      expect(state === pdfStatus.ok || state <= pdfStatus.more).toBe(true);
    }
  });
});

describe("PDF engine: documents", () => {
  it("makes a PDF whose structure checks out and whose images are the JPEGs, byte for byte", async () => {
    const images = [picture(120, 80, 3), picture(60, 90, 5), withOrientation(picture(100, 50, 7), 6)];
    const pdf = engine.createDocument();
    for (const image of images) {
      const found = info(engine.jpegInfo(image));
      const sideways = found.orientation >= 5;
      pdf.addJpeg(new Blob([image]), found,
        pageLayout(sideways ? found.height : found.width, sideways ? found.width : found.height, a4));
    }
    const blob = pdf.finish();
    expect(blob.type).toBe("application/pdf");
    const read = readPdf(await bytesOf(blob));
    expect(read.count).toBe(3);
    expect(read.size).toBe(3 + 3 * 3 + 1);
    // Wide picture: landscape A4. Tall and turned pictures: portrait.
    expect([read.pages[0].width, read.pages[0].height]).toEqual([841.89, 595.28]);
    expect([read.pages[1].width, read.pages[1].height]).toEqual([595.28, 841.89]);
    expect([read.pages[2].width, read.pages[2].height]).toEqual([595.28, 841.89]);
    read.pages.forEach((page, index) => {
      expect(Buffer.from(page.image).equals(Buffer.from(images[index]))).toBe(true);
      expect(page.imageDict).toContain("/Filter/DCTDecode");
      expect(page.imageDict).toContain("/ColorSpace/DeviceRGB");
    });
    expect(read.pages[0].imageDict).toContain("/Width 120/Height 80/");
    // The turned picture's matrix swaps its sides: drawn 90° clockwise.
    expect(read.pages[2].commands).toMatch(/^q\n0 -\d+(\.\d+)? \d+(\.\d+)? 0 [\d.]+ [\d.]+ cm\n\/Im0 Do\nQ$/);
    // The embedded pictures still decode.
    const decoded = jpeg.decode(read.pages[1].image);
    expect([decoded.width, decoded.height]).toEqual([60, 90]);
  });

  it("fits pages to pictures, with margins", async () => {
    const image = picture(400, 300);
    const pdf = engine.createDocument();
    pdf.addJpeg(new Blob([image]), info(engine.jpegInfo(image)), pageLayout(400, 300, { size: "fit", turn: "auto", margin: "none" }));
    pdf.addJpeg(new Blob([image]), info(engine.jpegInfo(image)), pageLayout(400, 300, { size: "fit", turn: "auto", margin: "big" }));
    const read = readPdf(await bytesOf(pdf.finish()));
    expect([read.pages[0].width, read.pages[0].height]).toEqual([300, 225]);
    expect(read.pages[0].commands).toBe("q\n300 0 0 225 0 0 cm\n/Im0 Do\nQ");
    expect([read.pages[1].width, read.pages[1].height]).toEqual([408, 333]);
    expect(read.pages[1].commands).toBe("q\n300 0 0 225 54 54 cm\n/Im0 Do\nQ");
  });

  it("takes up to the page limit, and a newer document stops an older one", async () => {
    const image = picture(8, 8);
    const found = info(engine.jpegInfo(image));
    const box = pageLayout(8, 8, a4);
    const pdf = engine.createDocument();
    for (let i = 0; i < maxPages; i++) pdf.addJpeg(new Blob([image]), found, box);
    expect(() => pdf.addJpeg(new Blob([image]), found, box)).toThrow(PdfError);
    expect(readPdf(await bytesOf(pdf.finish())).count).toBe(maxPages);

    const older = engine.createDocument();
    older.addJpeg(new Blob([image]), found, box);
    const newer = engine.createDocument();
    expect(() => older.addJpeg(new Blob([image]), found, box)).toThrow(PdfError);
    expect(() => older.finish()).toThrow(PdfError);
    expect(() => newer.finish()).toThrow(PdfError); // no pages yet
  });

  it("refuses a box outside the page", () => {
    const image = picture(8, 8);
    const pdf = engine.createDocument();
    expect(() => pdf.addJpeg(new Blob([image]), info(engine.jpegInfo(image)),
      { pageWidth: 10000, pageHeight: 10000, x: 5000, y: 0, width: 6000, height: 100 })).toThrow(PdfError);
  });
});

describe("Images to PDF layout", () => {
  const sizes = ["fit", "a4", "letter"] as const, turns = ["auto", "portrait", "landscape"] as const, margins = ["none", "small", "big"] as const;

  it("keeps every picture inside its page, centred, keeping its shape", () => {
    const pictures = [[1, 1], [4000, 3000], [3000, 4000], [100, 5000], [60000, 200], [65535, 65535], [17, 3]];
    for (const [w, h] of pictures) for (const size of sizes) for (const turn of turns) for (const margin of margins) {
      const box = pageLayout(w, h, { size, turn, margin });
      const where = `${w}x${h} ${size} ${turn} ${margin}`;
      expect(box.pageWidth, where).toBeLessThanOrEqual(1440000);
      expect(box.pageHeight, where).toBeLessThanOrEqual(1440000);
      expect(Math.min(box.pageWidth, box.pageHeight), where).toBeGreaterThanOrEqual(300);
      expect(box.x, where).toBeGreaterThanOrEqual(0);
      expect(box.y, where).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width, where).toBeLessThanOrEqual(box.pageWidth);
      expect(box.y + box.height, where).toBeLessThanOrEqual(box.pageHeight);
      expect(Math.abs(box.pageWidth - box.width - 2 * box.x), where).toBeLessThanOrEqual(1);
      expect(Math.abs(box.width / box.height - w / h) / (w / h), where).toBeLessThan(0.02 + 2 / Math.min(box.width, box.height));
      for (const value of Object.values(box)) expect(Number.isInteger(value)).toBe(true);
    }
  });

  it("uses paper sizes, directions and margins", () => {
    expect(pageLayout(3000, 4000, a4)).toMatchObject({ pageWidth: 59528, pageHeight: 84189 });
    expect(pageLayout(4000, 3000, a4)).toMatchObject({ pageWidth: 84189, pageHeight: 59528 });
    expect(pageLayout(4000, 3000, { ...a4, turn: "portrait" })).toMatchObject({ pageWidth: 59528, pageHeight: 84189 });
    expect(pageLayout(3000, 4000, { size: "letter", turn: "landscape", margin: "none" }))
      .toEqual({ pageWidth: 79200, pageHeight: 61200, x: 16650, y: 0, width: 45900, height: 61200 });
    // A tall picture on A4 with small margins fills the height inside the margins.
    const box = pageLayout(1000, 2000, a4);
    expect(box.height).toBe(84189 - 3600);
    expect(box.y).toBe(1800);
    // Fit to image: 96 pixels per inch, but never past 200 inches.
    expect(pageLayout(960, 480, { size: "fit", turn: "auto", margin: "none" })).toMatchObject({ pageWidth: 72000, pageHeight: 36000 });
    expect(pageLayout(40000, 100, { size: "fit", turn: "auto", margin: "none" }).pageWidth).toBe(1440000);
  });

  it("names the file, moves items and has limits", () => {
    expect(pdfFileName(["scan.jpg"])).toBe("scan.pdf");
    expect(pdfFileName(["my.photo.png"])).toBe("my.photo.pdf");
    expect(pdfFileName([".jpg"])).toBe(".jpg.pdf");
    expect(pdfFileName(['a:b*c?.jpg'])).toBe("a b c.pdf");
    expect(pdfFileName(["a.jpg", "b.jpg"])).toBe("images.pdf");
    expect(moveItem(["a", "b", "c"], 0, 2)).toEqual(["b", "c", "a"]);
    expect(moveItem(["a", "b", "c"], 2, 0)).toEqual(["c", "a", "b"]);
    expect(moveItem(["a", "b", "c"], 1, 9)).toEqual(["a", "c", "b"]);
    expect(moveItem(["a", "b"], 5, 0)).toEqual(["a", "b"]);
    expect(maxImages).toBeLessThanOrEqual(maxPages);
    expect(() => pageLayout(0, 10, a4)).toThrow(RangeError);
  });
});
