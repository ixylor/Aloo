import { describe, it, expect, beforeAll } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { inflateSync, deflateSync } from "node:zlib";
import { createPdfEditEngine, type PdfEditEngine } from "../../engines/pdfedit/js/pdfedit";
import { createPdfEngine, type JpegInfo, type PdfEngine } from "../../engines/pdf/js/pdf";
import { createJpegEngine } from "../../engines/image/js/jpeg";
import { pageLayout } from "../../apps/web/src/lib/pdf-layout";
import {
  chooseQuality, compressPdf, estimateBytes, jpegComponents, looksLikePhoto, pictureDpi, scaledSize, shrinkToRgba,
} from "../../apps/web/src/lib/pdf-compress";

const WASM = "engines/pdfedit/build/pdfedit.wasm";
let engine: PdfEditEngine;
let writer: PdfEngine;
let jpeg: Awaited<ReturnType<typeof createJpegEngine>>;

beforeAll(async () => {
  expect(existsSync(WASM), "run `pnpm build:wasm` first").toBe(true);
  engine = await createPdfEditEngine(readFileSync(WASM));
  writer = await createPdfEngine(readFileSync("engines/pdf/build/pdf.wasm"));
  jpeg = await createJpegEngine(readFileSync("engines/image/build/image.wasm"));
});

const KB = 1024;
const latin = (bytes: Uint8Array) => Buffer.from(bytes).toString("latin1");

/** A photo-like picture: soft shapes and fine grain, like a camera picture. */
function photo(width: number, height: number, seed: number) {
  const rgba = new Uint8ClampedArray(width * height * 4);
  let state = seed * 2654435761 >>> 0;
  const random = () => ((state = (state * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4;
      const grain = (random() - 0.5) * 40;
      rgba[at] = 128 + 90 * Math.sin(x / 37 + seed) + grain;
      rgba[at + 1] = 128 + 90 * Math.cos(y / 23 - seed) + grain;
      rgba[at + 2] = 128 + 60 * Math.sin((x + y) / 51) + grain;
      rgba[at + 3] = 255;
    }
  }
  return rgba;
}

/** A PDF of `count` A4 pages, each one full-page photo saved at high quality. */
async function photoPdf(count: number, width = 1600, height = 1200) {
  const pdf = writer.createDocument();
  for (let i = 0; i < count; i++) {
    const image = jpeg.encode(photo(width, height, i + 1), width, height, 92);
    const info = writer.jpegInfo(image) as JpegInfo;
    pdf.addJpeg(new Blob([image]), info, pageLayout(width, height, { size: "a4", turn: "auto", margin: "small" }));
  }
  return new Uint8Array(await pdf.finish().arrayBuffer());
}

/** A hand-made PDF from object bodies (object i + 1 is objects[i]); object 1 is the catalog. */
function buildPdf(objects: (string | Buffer)[]) {
  const parts: Buffer[] = [Buffer.from("%PDF-1.7\n%\xe2\xe3\xcf\xd3\n", "latin1")];
  let at = parts[0].length;
  const offsets: number[] = [];
  objects.forEach((body, index) => {
    const chunk = Buffer.concat([Buffer.from(`${index + 1} 0 obj\n`, "latin1"),
      typeof body === "string" ? Buffer.from(body, "latin1") : body, Buffer.from("\nendobj\n", "latin1")]);
    offsets.push(at);
    at += chunk.length;
    parts.push(chunk);
  });
  const xref = [`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`,
    ...offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`),
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${at}\n%%EOF\n`].join("");
  parts.push(Buffer.from(xref, "latin1"));
  return new Uint8Array(Buffer.concat(parts));
}

function stream(dict: string, data: Buffer) {
  return Buffer.concat([Buffer.from(`<< ${dict} /Length ${data.length} >>\nstream\n`, "latin1"), data, Buffer.from("\nendstream", "latin1")]);
}

/** One A4 page with text and, optionally, pictures named /Im1, /Im2 … (objects 6 on). */
function textPdf(pictures: (string | Buffer)[] = [], extra: (string | Buffer)[] = []) {
  const draw = pictures.map((_, index) => `q 200 0 0 150 ${50 + index * 10} 400 cm /Im${index + 1} Do Q`).join("\n");
  const content = Buffer.from(`BT /F1 24 Tf 72 720 Td (Hello Alloo text) Tj ET\n${draw}\n`, "latin1");
  const xobjects = pictures.map((_, index) => `/Im${index + 1} ${index + 6} 0 R`).join(" ");
  return buildPdf([
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> /XObject << ${xobjects} >> >> >>`,
    stream("", content),
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ...pictures,
    ...extra,
  ]);
}

/** Every stream: its dictionary text and raw data. */
function streamsOf(bytes: Uint8Array) {
  const text = latin(bytes);
  const found: { number: number; dict: string; data: Buffer }[] = [];
  for (const match of text.matchAll(/(\d+) 0 obj\s*(<<[\s\S]*?>>)\s*stream\r?\n/g)) {
    const length = Number(/\/Length (\d+)/.exec(match[2])?.[1] ?? -1);
    const start = match.index! + match[0].length;
    found.push({ number: Number(match[1]), dict: match[2], data: Buffer.from(bytes.subarray(start, start + length)) });
  }
  return found;
}

/** The file's text with every Flate stream unpacked (object streams, content streams). */
function allText(bytes: Uint8Array) {
  return [latin(bytes), ...streamsOf(bytes).map(({ dict, data }) => {
    if (!/\/FlateDecode/.test(dict)) return "";
    try {
      return inflateSync(data).toString("latin1");
    } catch {
      return "";
    }
  })].join("\n");
}

function pagesOf(bytes: Uint8Array) {
  const document = engine.open(bytes);
  try {
    return engine.pages(document);
  } finally {
    engine.close(document);
  }
}

describe("compress PDF: sizes and estimates", () => {
  it("works out a picture's resolution across its page and shrinks it to a limit", () => {
    const a4 = { pageWidth: 595, pageHeight: 842 };
    expect(pictureDpi({ width: 2480, height: 3508, ...a4 })).toBeCloseTo(300, 0);
    expect(scaledSize({ width: 2480, height: 3508, ...a4 }, 150)).toEqual({ width: 1240, height: 1754 });
    expect(scaledSize({ width: 800, height: 600, ...a4 }, 150)).toEqual({ width: 800, height: 600 });
    expect(scaledSize({ width: 2480, height: 3508, ...a4 }, 0)).toEqual({ width: 2480, height: 3508 });
  });

  it("estimates sizes between measured qualities and picks the best quality that fits", () => {
    const samples = [[85, 1000], [65, 500], [45, 300]] as const;
    expect(estimateBytes(samples, 85)).toBe(1000);
    expect(estimateBytes(samples, 90)).toBe(1000);
    expect(estimateBytes(samples, 30)).toBe(300);
    const middle = estimateBytes(samples, 75);
    expect(middle).toBeGreaterThan(500);
    expect(middle).toBeLessThan(1000);
    const pictures = [{ samples, keepBytes: 2000 }, { samples, keepBytes: 400 }];
    // At 65: 500 + min(400, 500) = 900 plus 100 fixed.
    expect(chooseQuality(pictures, 100, 1000, 40, 85)).toBe(65);
    expect(chooseQuality(pictures, 100, 400, 40, 85)).toBeNull();
    expect(chooseQuality([{ samples: [], keepBytes: 50, lossless: true }], 100, 150, 40, 85)).toBe(85);
  });

  it("averages pixels down and widens gray and RGB to RGBA", () => {
    const gray = new Uint8Array([0, 100, 200, 50]);
    expect([...shrinkToRgba(gray, 2, 2, 1, 1, 1)]).toEqual([88, 88, 88, 255]);
    const rgb = new Uint8Array([10, 20, 30, 40, 50, 60]);
    expect([...shrinkToRgba(rgb, 2, 1, 3, 2, 1)]).toEqual([10, 20, 30, 255, 40, 50, 60, 255]);
    expect(() => shrinkToRgba(rgb, 2, 1, 3, 3, 1)).toThrow(RangeError);
  });

  it("tells photos from drawings and reads a JPEG's colour components", () => {
    const flat = new Uint8Array(300 * 300 * 3).fill(255);
    expect(looksLikePhoto(flat, 3, 300 * 300)).toBe(false);
    const rgba = photo(300, 300, 3);
    expect(looksLikePhoto(rgba, 4, 300 * 300)).toBe(true);
    expect(jpegComponents(jpeg.encode(rgba, 300, 300, 80))).toBe(3);
    expect(jpegComponents(new Uint8Array([1, 2, 3]))).toBe(0);
  });
});

describe("compress PDF (qpdf + MozJPEG, WebAssembly)", () => {
  it("lands under 100, 200 and 500 KB targets for a photo-heavy PDF, keeping every page", async () => {
    const source = await photoPdf(4);
    expect(source.length).toBeGreaterThan(1500 * KB);
    for (const target of [100, 200, 500]) {
      const started = performance.now();
      const result = await compressPdf(engine, jpeg, source, { targetBytes: target * KB });
      const seconds = (performance.now() - started) / 1000;
      console.log(`photo PDF ${(source.length / KB).toFixed(0)} KB -> ${(result.bytes.length / KB).toFixed(0)} KB ` +
        `(target ${target} KB, quality ${result.quality}, dpi ${result.dpi || "kept"}) in ${seconds.toFixed(1)} s`);
      expect(result.hitTarget).toBe(true);
      expect(result.bytes.length).toBeLessThanOrEqual(target * KB);
      // Just under, not far under: the quality is the best that fits.
      expect(result.bytes.length).toBeGreaterThan(target * KB * 0.6);
      expect(result.pages).toBe(4);
      expect(pagesOf(result.bytes)).toBe(4);
      expect(result.changed).toBe(4);
    }
  }, 120_000);

  it("says when a target cannot be met at the lowest resolution and gives the smallest file", async () => {
    const source = await photoPdf(2, 1200, 900);
    const result = await compressPdf(engine, jpeg, source, { targetBytes: 2 * KB });
    expect(result.hitTarget).toBe(false);
    expect(result.keptOriginal).toBe(false);
    expect(result.dpi).toBe(90);
    expect(result.bytes.length).toBeLessThan(source.length / 4);
    expect(pagesOf(result.bytes)).toBe(2);
  }, 60_000);

  it("keeps a file already under the target as it is", async () => {
    const source = await photoPdf(1, 400, 300);
    const result = await compressPdf(engine, jpeg, source, { targetBytes: 5000 * KB });
    expect(result.alreadyUnder).toBe(true);
    expect(result.keptOriginal).toBe(true);
    expect(result.bytes).toBe(source);
  });

  it("presets: smaller from best to smallest, never larger than the original", async () => {
    const source = await photoPdf(2);
    const sizes = [];
    for (const preset of ["best", "balanced", "smallest"] as const) {
      const result = await compressPdf(engine, jpeg, source, { preset });
      expect(result.bytes.length).toBeLessThan(source.length);
      expect(pagesOf(result.bytes)).toBe(2);
      sizes.push(result.bytes.length);
    }
    expect(sizes[0]).toBeGreaterThan(sizes[1]);
    expect(sizes[1]).toBeGreaterThan(sizes[2]);
  }, 60_000);

  it("a text-only PDF stays valid, keeps its text and is never larger", async () => {
    const source = textPdf();
    for (const options of [{ preset: "smallest" as const }, { targetBytes: 100 }]) {
      const result = await compressPdf(engine, jpeg, source, options);
      expect(result.bytes.length).toBeLessThanOrEqual(source.length);
      expect(result.pictures).toBe(0);
      expect(pagesOf(result.bytes)).toBe(1);
      expect(allText(result.bytes)).toContain("(Hello Alloo text) Tj");
    }
  });

  it("keeps text selectable and transparency exact while photos are made smaller", async () => {
    const width = 400, height = 300;
    const rgba = photo(width, height, 7);
    const rgb = Buffer.alloc(width * height * 3);
    const alpha = Buffer.alloc(width * height);
    for (let i = 0; i < width * height; i++) {
      rgb[i * 3] = rgba[i * 4]; rgb[i * 3 + 1] = rgba[i * 4 + 1]; rgb[i * 3 + 2] = rgba[i * 4 + 2];
      alpha[i] = (i % width) < width / 2 ? 255 : (i * 7) % 256;
    }
    const source = textPdf(
      [stream(`/Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /SMask 7 0 R`, deflateSync(rgb))],
      [stream(`/Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode`, deflateSync(alpha))],
    );
    const result = await compressPdf(engine, jpeg, source, { preset: "balanced" });
    expect(result.changed).toBe(1);
    expect(result.bytes.length).toBeLessThan(source.length);
    const streams = streamsOf(result.bytes);
    const picture = streams.find(({ dict }) => /\/DCTDecode/.test(dict))!;
    expect(picture.dict).toMatch(/\/SMask \d+ 0 R/);
    const maskNumber = Number(/\/SMask (\d+) 0 R/.exec(picture.dict)![1]);
    const mask = streams.find(({ number }) => number === maskNumber)!;
    expect(mask.dict).toMatch(/\/FlateDecode/);
    expect(mask.dict).not.toMatch(/\/DCTDecode/);
    expect(inflateSync(mask.data).equals(alpha)).toBe(true);
    expect(allText(result.bytes)).toContain("(Hello Alloo text) Tj");
    expect(allText(result.bytes)).toMatch(/\/BaseFont\s*\/Helvetica/);
  });

  it("leaves drawings lossless and pictures in other formats untouched", async () => {
    const width = 300, height = 200;
    const drawing = Buffer.alloc(width * height * 3, 255);
    for (let x = 0; x < width; x++) drawing.fill(0, (100 * width + x) * 3, (100 * width + x) * 3 + 3);
    const unknown = Buffer.from("ALLOO-JPX-DATA-".repeat(40), "latin1");
    const cmyk = Buffer.from(jpeg.encode(photo(64, 64, 2), 64, 64, 90));
    const source = textPdf([
      stream(`/Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode`, deflateSync(drawing, { level: 1 })),
      stream("/Type /XObject /Subtype /Image /Width 64 /Height 64 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /JPXDecode", unknown),
      // A CMYK picture is outside what is made smaller.
      stream("/Type /XObject /Subtype /Image /Width 64 /Height 64 /ColorSpace /DeviceCMYK /BitsPerComponent 8 /Filter /DCTDecode", cmyk),
    ]);
    for (const options of [{ preset: "smallest" as const }, { targetBytes: 1 * KB }]) {
      const result = await compressPdf(engine, jpeg, source, options);
      expect(result.pictures).toBe(1);
      expect(result.changed).toBe(0);
      const streams = streamsOf(result.bytes);
      const jpx = streams.find(({ dict }) => /\/JPXDecode/.test(dict))!;
      expect(jpx.data.equals(unknown)).toBe(true);
      const kept = streams.find(({ dict }) => /\/DeviceCMYK/.test(dict))!;
      expect(kept.data.equals(cmyk)).toBe(true);
      const lossless = streams.find(({ dict }) => /\/Width 300/.test(dict))!;
      expect(lossless.dict).toMatch(/\/FlateDecode/);
      expect(inflateSync(lossless.data).equals(drawing)).toBe(true);
      expect(pagesOf(result.bytes)).toBe(1);
    }
  });

  it("frees what it uses: many rounds do not grow memory without end", async () => {
    const source = await photoPdf(1, 800, 600);
    for (let round = 0; round < 3; round++) await compressPdf(engine, jpeg, source, { preset: "balanced" });
    const settled = engine.memoryBytes();
    for (let round = 0; round < 10; round++) await compressPdf(engine, jpeg, source, { preset: "balanced" });
    expect(engine.memoryBytes()).toBeLessThanOrEqual(settled + 4 * 1024 * 1024);
  }, 60_000);
});
