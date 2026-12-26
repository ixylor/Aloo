import { describe, it, expect, beforeAll } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { createBinaryEngine } from "../../engines/binary/js/binary";
import { extensionOf, hexBytes, judgeName, withArticle, withExtension } from "../../apps/web/src/lib/file-type";

const WASM = "engines/binary/build/binary.wasm";
const enc = (s: string) => new TextEncoder().encode(s);
const bytes = (...xs: (number | string | Uint8Array)[]) => {
  const out: number[] = [];
  for (const x of xs) typeof x === "string" ? out.push(...enc(x)) : typeof x === "number" ? out.push(x) : out.push(...x);
  return new Uint8Array(out);
};
const pad = (u: Uint8Array, n = 64) => { const o = new Uint8Array(Math.max(n, u.length)); o.set(u); return o; };
const le16 = (n: number) => [n & 0xff, n >> 8];

/** A ZIP local file header with stored content. */
function zipEntry(name: string, content = "", flags = 0) {
  const body = enc(content);
  return bytes("PK", 3, 4, ...le16(20), ...le16(flags), ...le16(0), 0, 0, 0, 0, 0, 0, 0, 0,
    body.length, 0, 0, 0, body.length, 0, 0, 0, ...le16(name.length), ...le16(0), name, body);
}
const ftyp = (major: string, ...compatible: string[]) =>
  bytes(0, 0, 0, 16 + 4 * compatible.length, "ftyp", major, 0, 0, 0, 0, ...compatible);

let eng: Awaited<ReturnType<typeof createBinaryEngine>>;

beforeAll(async () => {
  expect(existsSync(WASM), "run `pnpm build:wasm` first").toBe(true);
  eng = await createBinaryEngine(readFileSync(WASM));
});

describe("binary engine: everyday file types", () => {
  const cases: [string, Uint8Array, string, string][] = [
    ["docx", bytes(zipEntry("[Content_Types].xml", "<Types/>"), zipEntry("_rels/.rels", "<x/>"), zipEntry("word/document.xml", "<w/>")), "docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
    ["xlsx with data descriptors", bytes(zipEntry("[Content_Types].xml", "", 8), zipEntry("xl/workbook.xml", "", 8)), "xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
    ["pptx", zipEntry("ppt/presentation.xml", "<p/>"), "pptx", "application/vnd.openxmlformats-officedocument.presentationml.presentation"],
    ["odt", zipEntry("mimetype", "application/vnd.oasis.opendocument.text"), "odt", "application/vnd.oasis.opendocument.text"],
    ["epub", zipEntry("mimetype", "application/epub+zip"), "epub", "application/epub+zip"],
    ["plain zip", zipEntry("photos/a.jpg", "xyz"), "zip", "application/zip"],
    ["heic", ftyp("heic", "mif1", "heic"), "heic", "image/heic"],
    ["heic from mif1", ftyp("mif1", "mif1", "heic"), "heic", "image/heic"],
    ["avif from mif1", ftyp("mif1", "mif1", "avif"), "avif", "image/avif"],
    ["m4a", ftyp("M4A ", "M4A ", "isom"), "m4a", "audio/mp4"],
    ["mp4 listing M4A", ftyp("isom", "isom", "M4A "), "mp4", "video/mp4"],
    ["webm", bytes(0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 1, 0x42, 0x82, 0x84, "webm"), "webm", "video/webm"],
    ["mkv", bytes(0x1a, 0x45, 0xdf, 0xa3, 0xa3, 0x42, 0x82, 0x88, "matroska"), "mkv", "video/x-matroska"],
    ["ogg", bytes("OggS", 0, 2, new Uint8Array(20), 1, 30, "\x01vorbis"), "ogg", "audio/ogg"],
    ["opus", bytes("OggS", 0, 2, new Uint8Array(20), 1, 19, "OpusHead"), "opus", "audio/ogg"],
    ["flac", bytes("fLaC", 0, 0, 0, 0x22), "flac", "audio/flac"],
    ["flac behind ID3", bytes("ID3", 4, 0, 0, 0, 0, 0, 5, 0, 0, 0, 0, 0, "fLaC"), "flac", "audio/flac"],
    ["mp3 without a tag", bytes(0xff, 0xfb, 0x90, 0x64), "mp3", "audio/mpeg"],
    ["utf-8 text", bytes(0xef, 0xbb, 0xbf, "hello"), "txt", "text/plain"],
    ["rtf", bytes("{\\rtf1\\ansi"), "rtf", "application/rtf"],
    ["elf", bytes(0x7f, "ELF", 2, 1, 1), "elf", "application/x-elf"],
    ["xml", bytes("<?xml version=\"1.0\"?>"), "xml", "application/xml"],
  ];
  for (const [name, head, ext, mime] of cases) {
    it(`detects ${name}`, () => {
      const r = eng.detect(pad(head));
      expect(r?.ext).toBe(ext);
      expect(r?.mime).toBe(mime);
      expect(r?.label.length).toBeGreaterThan(0);
    });
  }

  it("tells older Office files apart by their main stream", () => {
    const cfb = (stream: string) => {
      const out = new Uint8Array(2048);
      out.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
      [...stream].forEach((c, i) => { out[1024 + i * 2] = c.charCodeAt(0); });
      return out;
    };
    expect(eng.detect(cfb("WordDocument"))?.ext).toBe("doc");
    expect(eng.detect(cfb("Workbook"))?.ext).toBe("xls");
    expect(eng.detect(cfb("PowerPoint Document"))?.ext).toBe("ppt");
    expect(eng.detect(cfb("Other"))?.ext).toBe("cfb");
  });

  it("looks up to 64 KB in: a disc image's mark at 32 KB", () => {
    const iso = new Uint8Array(40000);
    iso.set(enc("CD001"), 32769);
    expect(eng.detect(iso)?.ext).toBe("iso");
    expect(eng.detect(iso.subarray(0, 32772))).toBeNull();
  });

  it("is safe on every cut-short prefix of a docx header", () => {
    const docx = bytes(zipEntry("[Content_Types].xml", "<Types/>"), zipEntry("word/document.xml", "<w/>"));
    for (let n = 0; n <= docx.length; n++) {
      const r = eng.detect(docx.subarray(0, n));
      if (n < 4) expect(r).toBeNull();
      else expect(["zip", "docx"]).toContain(r?.ext);
    }
    expect(eng.detect(docx)?.ext).toBe("docx");
  });
});

describe("file type: names", () => {
  const png = { ext: "png", mime: "image/png", label: "PNG image" };
  const exe = { ext: "exe", mime: "application/vnd.microsoft.portable-executable", label: "Windows program" };
  const text = { ext: "txt", mime: "text/plain", label: "Text file (UTF-8)" };

  it("reads the extension", () => {
    expect(extensionOf("holiday.JPG")).toBe("jpg");
    expect(extensionOf("archive.tar.gz")).toBe("gz");
    expect(extensionOf("README")).toBe("");
    expect(extensionOf(".bashrc")).toBe("");
    expect(withExtension("holiday.jpg", "png")).toBe("holiday.png");
    expect(withExtension("scan", "pdf")).toBe("scan.pdf");
    expect(withExtension(".jpg", "png")).toBe(".jpg.png");
  });

  it("uses the right article", () => {
    expect(withArticle("PNG image")).toBe("a PNG image");
    expect(withArticle("MP4 video")).toBe("an MP4 video");
    expect(withArticle("Excel spreadsheet")).toBe("an Excel spreadsheet");
    expect(withArticle("Bitmap image")).toBe("a bitmap image");
    expect(withArticle("Older Microsoft Office file")).toBe("an older Microsoft Office file");
    expect(withArticle("Word document")).toBe("a Word document");
  });

  it("flags a wrong extension and offers the right name", () => {
    const v = judgeName("holiday.jpg", png);
    expect(v.state).toBe("mismatch");
    expect(v.message).toBe("This file is a PNG image, but its name ends in .jpg — the extension doesn't match.");
    expect(v.hint).toMatch(/\.png/);
    expect(v.rename).toBe("holiday.png");
  });

  it("accepts usual alternatives", () => {
    expect(judgeName("photo.JPEG", { ext: "jpg", mime: "image/jpeg", label: "JPEG image" }).state).toBe("match");
    expect(judgeName("app.apk", { ext: "zip", mime: "application/zip", label: "ZIP archive" }).state).toBe("match");
    expect(judgeName("data.csv", text).state).toBe("match");
    expect(judgeName("notes.pdf", text).state).toBe("mismatch");
    expect(judgeName("old.xls", { ext: "cfb", mime: "application/x-cfb", label: "Older Microsoft Office file" }).state).toBe("match");
  });

  it("suggests an extension when there is none", () => {
    const v = judgeName("scan", png);
    expect(v.state).toBe("missing");
    expect(v.rename).toBe("scan.png");
  });

  it("never offers to rename to a program and warns about disguised ones", () => {
    const v = judgeName("invoice.pdf", exe);
    expect(v.state).toBe("mismatch");
    expect(v.rename).toBeUndefined();
    expect(v.hint).toMatch(/careful/i);
    expect(judgeName("setup", exe).rename).toBeUndefined();
    expect(judgeName("setup.exe", exe).state).toBe("match");
  });

  it("says plainly when it doesn't know", () => {
    const v = judgeName("notes.txt", null);
    expect(v.state).toBe("unknown");
    expect(v.message).toBe("Alloo doesn't recognise this kind of file. It may be plain text or a rare format.");
    expect(hexBytes(enc("hello world, this is text"))).toBe("68 65 6c 6c 6f 20 77 6f 72 6c 64 2c 20 74 68 69");
  });
});
