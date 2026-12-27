import { describe, it, expect, beforeAll } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { inflateSync } from "node:zlib";
import { createPdfEditEngine, PdfEditError, pdfEditStatus, type PdfEditEngine } from "../../engines/pdfedit/js/pdfedit";

const WASM = "engines/pdfedit/build/pdfedit.wasm";
let engine: PdfEditEngine;

beforeAll(async () => {
  expect(existsSync(WASM), "run `pnpm build:wasm` first").toBe(true);
  engine = await createPdfEditEngine(readFileSync(WASM));
});

const latin1 = (bytes: Uint8Array) => Buffer.from(bytes).toString("latin1");

/** Writes objects (bodies, numbered from 1) as a PDF with a correct cross-reference table. */
function assemble(objects: (string | Buffer)[], trailer: string) {
  const parts: Buffer[] = [Buffer.from("%PDF-1.4\n", "latin1")];
  let size = parts[0].length;
  const offsets = objects.map((object, index) => {
    const offset = size;
    const chunk = Buffer.concat([Buffer.from(`${index + 1} 0 obj\n`, "latin1"),
      typeof object === "string" ? Buffer.from(object, "latin1") : object, Buffer.from("\nendobj\n", "latin1")]);
    parts.push(chunk);
    size += chunk.length;
    return offset;
  });
  let table = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) table += `${String(offset).padStart(10, "0")} 00000 n \n`;
  table += `trailer\n<< /Size ${objects.length + 1} ${trailer} >>\nstartxref\n${size}\n%%EOF\n`;
  parts.push(Buffer.from(table, "latin1"));
  return new Uint8Array(Buffer.concat(parts));
}

/** Text pages "<label> page <n>"; `catalog`, `page` and `trailer` add keys, `extra` adds objects (from 3 + pages * 2). */
function textPdf(pages: number, label: string, more: { catalog?: string; page?: string; trailer?: string; extra?: string[] } = {}) {
  const objects: string[] = [];
  const kids = Array.from({ length: pages }, (_, index) => `${3 + index * 2} 0 R`).join(" ");
  objects.push(`<< /Type /Catalog /Pages 2 0 R ${more.catalog ?? ""} >>`);
  objects.push(`<< /Type /Pages /Kids [${kids}] /Count ${pages} >>`);
  for (let index = 0; index < pages; index++) {
    const text = `BT /F1 24 Tf 72 720 Td (${label} page ${index + 1}) Tj ET`;
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${4 + index * 2} 0 R ` +
      `/Resources << /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >> ${more.page ?? ""} >>`);
    objects.push(`<< /Length ${text.length} >>\nstream\n${text}\nendstream`);
  }
  return assemble([...objects, ...(more.extra ?? [])], `/Root 1 0 R ${more.trailer ?? ""}`);
}

/** The text drawn on each page, in file order, from the (possibly compressed) content streams. */
function pageTexts(bytes: Uint8Array) {
  const data = Buffer.from(bytes);
  const text = data.toString("latin1");
  const found: string[] = [];
  for (const match of text.matchAll(/(?<!end)stream\r?\n/g)) {
    const start = match.index! + match[0].length;
    const raw = data.subarray(start, text.indexOf("endstream", start));
    let content = raw.toString("latin1");
    try { content = inflateSync(raw).toString("latin1"); } catch { /* not compressed */ }
    for (const shown of content.matchAll(/\(([^)]*page \d+)\) Tj/g)) found.push(shown[1]);
  }
  return found;
}

/** A tiny reader for the last trailer dictionary of a PDF written without cross-reference streams. */
function trailerOf(bytes: Uint8Array) {
  const text = latin1(bytes);
  const at = text.lastIndexOf("trailer");
  expect(at).toBeGreaterThan(0);
  const dictionary = /^trailer\s*<<([\s\S]*?)>>\s*startxref/.exec(text.slice(at));
  expect(dictionary).not.toBeNull();
  return dictionary![1];
}

function caught(run: () => unknown) {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(PdfEditError);
    return error as PdfEditError;
  }
  throw new Error("expected an error");
}

function expectNoPassword(error: PdfEditError, password: string) {
  expect(error.message).not.toContain(password);
  expect(error.detail).not.toContain(password);
}

// RC4 and the PDF 1.4 password padding, to build a PDF that opens without a password but has
// limits set by an owner password (as many official PDFs do).
function rc4(key: Uint8Array, data: Uint8Array) {
  const s = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 0, j = 0; i < 256; i++) {
    j = (j + s[i] + key[i % key.length]) & 255;
    [s[i], s[j]] = [s[j], s[i]];
  }
  const out = new Uint8Array(data.length);
  for (let n = 0, i = 0, j = 0; n < data.length; n++) {
    i = (i + 1) & 255;
    j = (j + s[i]) & 255;
    [s[i], s[j]] = [s[j], s[i]];
    out[n] = data[n] ^ s[(s[i] + s[j]) & 255];
  }
  return out;
}
const md5 = (...parts: Uint8Array[]) => new Uint8Array(createHash("md5").update(Buffer.concat(parts)).digest());
const padding = Uint8Array.from([0x28, 0xbf, 0x4e, 0x5e, 0x4e, 0x75, 0x8a, 0x41, 0x64, 0x00, 0x4e, 0x56, 0xff, 0xfa, 0x01, 0x08,
  0x2e, 0x2e, 0x00, 0xb6, 0xd0, 0x68, 0x3e, 0x80, 0x2f, 0x0c, 0xa9, 0xfe, 0x64, 0x53, 0x69, 0x7a]);
const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");

function limitsOnlyPdf() {
  const ownerPad = Uint8Array.from([...Buffer.from("owner-secret", "latin1"), ...padding].slice(0, 32));
  const owner = rc4(md5(ownerPad).subarray(0, 5), padding);
  const id = new Uint8Array(16).fill(7);
  const permissions = -64; // no printing, no copying
  const p = new Uint8Array(4);
  new DataView(p.buffer).setInt32(0, permissions, true);
  const key = md5(padding, owner, p, id).subarray(0, 5);
  const user = rc4(key, padding);
  const text = "BT /F1 24 Tf 72 720 Td (Limited page 1) Tj ET";
  const objectKey = md5(key, Uint8Array.from([4, 0, 0, 0, 0])).subarray(0, 10);
  const content = Buffer.from(rc4(objectKey, Buffer.from(text, "latin1")));
  return assemble([
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R " +
      "/Resources << /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >> >>",
    Buffer.concat([Buffer.from(`<< /Length ${content.length} >>\nstream\n`, "latin1"), content, Buffer.from("\nendstream", "latin1")]),
    `<< /Filter /Standard /V 1 /R 2 /P ${permissions} /O <${hex(owner)}> /U <${hex(user)}> >>`,
  ], `/Root 1 0 R /Encrypt 5 0 R /ID [<${hex(id)}> <${hex(id)}>]`);
}

describe("PDF passwords (protect and unlock)", () => {
  it("protect → unlock gives back the same pages; the right password is needed", () => {
    const original = textPdf(3, "Aadhaar");
    expect(engine.lockState(original)).toBe("none");
    const password = "ASHA1990";
    const locked = engine.protect(original, password, { print: true });
    expect(locked.pages).toBe(3);
    const text = latin1(locked.bytes);
    expect(text).toMatch(/\/Encrypt/);
    expect(text).toMatch(/\/R 6/);
    expect(text).not.toContain(password);
    expect(pageTexts(locked.bytes)).toEqual([]);
    expect(engine.lockState(locked.bytes)).toBe("password");
    expect(caught(() => engine.open(locked.bytes)).status).toBe(pdfEditStatus.encrypted);

    for (const wrong of ["asha1990", "ASHA199", "", "ASHA1990 "]) {
      const error = caught(() => engine.unlock(locked.bytes, wrong));
      expect(error.status).toBe(pdfEditStatus.wrongPassword);
      expect(error.message).toBe("That password doesn't open this PDF.");
      if (wrong) expectNoPassword(error, wrong);
    }

    const unlocked = engine.unlock(locked.bytes, password);
    expect(unlocked.pages).toBe(3);
    expect(latin1(unlocked.bytes)).not.toMatch(/\/Encrypt/);
    expect(engine.lockState(unlocked.bytes)).toBe("none");
    expect(pageTexts(unlocked.bytes)).toEqual(pageTexts(original));
    expect(pageTexts(unlocked.bytes)).toEqual(["Aadhaar page 1", "Aadhaar page 2", "Aadhaar page 3"]);
  });

  it("each protected copy has fresh random keys", () => {
    const original = textPdf(1, "Key");
    const a = engine.protect(original, "same");
    const b = engine.protect(original, "same");
    expect(Buffer.from(a.bytes).equals(Buffer.from(b.bytes))).toBe(false);
  });

  it("passwords in other scripts work (UTF-8)", () => {
    const password = "पासवर्ड १९९० ñ";
    const locked = engine.protect(textPdf(2, "Hindi"), password);
    expect(caught(() => engine.unlock(locked.bytes, "पासवर्ड")).status).toBe(pdfEditStatus.wrongPassword);
    expect(engine.unlock(locked.bytes, password).pages).toBe(2);
  });

  it("printing and copying are allowed only when chosen", () => {
    const permissions = (bytes: Uint8Array) => Number(/\/P (-?\d+)/.exec(latin1(bytes))![1]);
    const original = textPdf(1, "Rules");
    const none = permissions(engine.protect(original, "x").bytes);
    expect(none & 4).toBe(0);
    expect(none & 16).toBe(0);
    const print = permissions(engine.protect(original, "x", { print: true }).bytes);
    expect(print & 4).toBe(4);
    expect(print & 16).toBe(0);
    const copy = permissions(engine.protect(original, "x", { copy: true }).bytes);
    expect(copy & 4).toBe(0);
    expect(copy & 16).toBe(16);
    // Changing the document is never allowed.
    expect(print & 8).toBe(0);
  });

  it("a PDF that opens without a password but has limits: the limits are removed", () => {
    const limited = limitsOnlyPdf();
    expect(engine.lockState(limited)).toBe("limits");
    expect(caught(() => engine.open(limited)).status).toBe(pdfEditStatus.encrypted);
    const freed = engine.unlock(limited, "");
    expect(freed.pages).toBe(1);
    expect(latin1(freed.bytes)).not.toMatch(/\/Encrypt/);
    expect(pageTexts(freed.bytes)).toEqual(["Limited page 1"]);
    // The owner password works too.
    expect(engine.unlock(limited, "owner-secret").pages).toBe(1);
  });

  it("errors never contain the password", () => {
    // qpdf's own messages name the file "input.pdf"; a password equal to that is not repeated.
    for (const password of ["input.pdf", "pdf", "secret"]) {
      expectNoPassword(caught(() => engine.unlock(new TextEncoder().encode("not a PDF"), password)), password);
      const locked = engine.protect(textPdf(1, "Twice"), "first");
      const again = caught(() => engine.protect(locked.bytes, password));
      expect(again.status).toBe(pdfEditStatus.encrypted);
      expectNoPassword(again, password);
      const wrong = caught(() => engine.unlock(locked.bytes, password));
      expectNoPassword(wrong, password);
    }
    expect(caught(() => engine.protect(textPdf(1, "Empty"), "")).status).toBe(pdfEditStatus.argument);
    expect(caught(() => engine.unlock(textPdf(1, "Long"), "x".repeat(2000))).status).toBe(pdfEditStatus.argument);
  });
});

describe("Repair PDF", () => {
  it("rebuilds a damaged index (cross-reference table) and keeps every page", () => {
    const original = textPdf(3, "Repair");
    const sound = engine.repair(original);
    expect(sound).toMatchObject({ pages: 3, index: false, other: false });

    // Bytes added after the header move every object: all the offsets in the table are wrong.
    const text = latin1(original);
    const damaged = new Uint8Array(Buffer.from(text.replace("%PDF-1.4\n", "%PDF-1.4\n% moved by a broken editor\n"), "latin1"));
    const fixed = engine.repair(damaged);
    expect(fixed.pages).toBe(3);
    expect(fixed.index).toBe(true);
    expect(pageTexts(fixed.bytes)).toEqual(["Repair page 1", "Repair page 2", "Repair page 3"]);
    const document = engine.open(fixed.bytes);
    try {
      expect(engine.pages(document)).toBe(3);
    } finally {
      engine.close(document);
    }

    // The cross-reference table is missing (startxref points at the trailer).
    const cut = text.replace(/xref\n0 [\s\S]*?trailer/, "trailer");
    const rebuilt = engine.repair(new Uint8Array(Buffer.from(cut, "latin1")));
    expect(rebuilt).toMatchObject({ pages: 3, index: true });
  });

  it("never claims success when no pages can be found", () => {
    const garbage = caught(() => engine.repair(new TextEncoder().encode("this is not a PDF at all")));
    expect(garbage.status).toBe(pdfEditStatus.unrepairable);
    expect(garbage.message).toMatch(/too damaged/);
    const empty = assemble(["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [] /Count 0 >>"], "/Root 1 0 R");
    expect(caught(() => engine.repair(empty)).status).toBe(pdfEditStatus.unrepairable);
  });

  it("asks for the password first on protected PDFs", () => {
    const locked = engine.protect(textPdf(1, "Locked"), "pw");
    expect(caught(() => engine.repair(locked.bytes)).status).toBe(pdfEditStatus.encrypted);
  });
});

describe("Remove PDF details", () => {
  const author = "FEFF" + Buffer.from("Asha Rao ✓", "utf16le").swap16().toString("hex");
  const xmp = "<x:xmpmeta xmlns:x='adobe:ns:meta/'>Asha</x:xmpmeta>";
  const detailed = () => textPdf(2, "Visible", {
    catalog: "/Metadata 7 0 R /PieceInfo << /Editor << /Private (draft 3) >> >>",
    page: "/Thumb 8 0 R",
    trailer: "/Info 9 0 R",
    extra: [
      `<< /Type /Metadata /Subtype /XML /Length ${xmp.length} >>\nstream\n${xmp}\nendstream`,
      "<< /Width 1 /Height 1 /BitsPerComponent 8 /ColorSpace /DeviceGray /Length 1 >>\nstream\nA\nendstream",
      `<< /Title (Bank statement) /Author <${author}> /Creator (Office Writer) /Producer (PDF Maker 9) ` +
        "/CreationDate (D:20240115093000+05'30') /ModDate (D:20240116) /Custom (Line one\nline two) >>",
    ],
  });

  it("shows what is found first", () => {
    const found = engine.details(detailed());
    expect(found.info).toEqual(expect.arrayContaining([
      { key: "Title", value: "Bank statement" },
      { key: "Author", value: "Asha Rao ✓" },
      { key: "Creator", value: "Office Writer" },
      { key: "Producer", value: "PDF Maker 9" },
      { key: "CreationDate", value: "D:20240115093000+05'30'" },
      { key: "Custom", value: "Line one line two" },
    ]));
    expect(found.info).toHaveLength(7);
    expect(found.xmpBytes).toBe(xmp.length);
    expect(found.pieceInfo).toBe(true);
    // Both pages share one thumbnail object, but each page points at it.
    expect(found.thumbnails).toBe(2);
    expect(engine.details(textPdf(1, "Plain"))).toEqual({ info: [], xmpBytes: null, pieceInfo: false, thumbnails: 0 });
  });

  it("removes /Info, XMP metadata and private data; pages stay the same", () => {
    const original = detailed();
    const clean = engine.removeDetails(original);
    expect(clean.pages).toBe(2);
    const text = latin1(clean.bytes);
    expect(trailerOf(clean.bytes)).not.toMatch(/\/Info/);
    expect(trailerOf(original)).toMatch(/\/Info/);
    expect(text).not.toMatch(/\/Metadata|\/PieceInfo|Bank statement|Office Writer|PDF Maker|xmpmeta/);
    expect(text).toMatch(/\/Thumb/);
    expect(pageTexts(clean.bytes)).toEqual(pageTexts(original));
    expect(engine.details(clean.bytes)).toEqual({ info: [], xmpBytes: null, pieceInfo: false, thumbnails: 2 });

    const noThumbs = engine.removeDetails(original, { thumbnails: true });
    expect(latin1(noThumbs.bytes)).not.toMatch(/\/Thumb/);
    expect(engine.details(noThumbs.bytes).thumbnails).toBe(0);
    expect(pageTexts(noThumbs.bytes)).toEqual(pageTexts(original));
  });

  it("asks for the password first on protected PDFs", () => {
    const locked = engine.protect(detailed(), "pw");
    expect(caught(() => engine.details(locked.bytes)).status).toBe(pdfEditStatus.encrypted);
    expect(caught(() => engine.removeDetails(locked.bytes)).status).toBe(pdfEditStatus.encrypted);
  });
});

describe("PDF details in plain words", () => {
  it("turns PDF dates and keys into readable lines", async () => {
    const { detailLines, pdfDate } = await import("../../apps/web/src/lib/pdf-details");
    expect(pdfDate("D:20240115093000+05'30'")).toBe("2024-01-15 09:30 (+05:30)");
    expect(pdfDate("D:20240116")).toBe("2024-01-16");
    expect(pdfDate("D:20240116120000Z")).toBe("2024-01-16 12:00 (UTC)");
    expect(pdfDate("yesterday")).toBe("yesterday");
    expect(detailLines({
      info: [{ key: "Producer", value: "PDF Maker 9" }, { key: "ModDate", value: "D:2023" }, { key: "Custom", value: "" }],
      xmpBytes: 3000, pieceInfo: true, thumbnails: 4,
    })).toEqual([
      { label: "PDF made by", value: "PDF Maker 9" },
      { label: "Last changed", value: "2023-01-01" },
      { label: "Custom", value: "(empty)" },
      { label: "Hidden document details (XMP)", value: "3 KB" },
      { label: "Private data from the app that made it", value: "yes" },
    ]);
  });
});
