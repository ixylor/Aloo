import { describe, it, expect, beforeAll } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { deflateRawSync, inflateRawSync, crc32 as zlibCrc32 } from "node:zlib";
import {
  createArchiveEngine, defaultBudget, dosDateTime, isAlreadyCompressed, uniqueName, ZipError, zipStatus, type ArchiveEngine,
} from "../../engines/archive/js/archive";

const WASM = "engines/archive/build/archive.wasm";
let engine: ArchiveEngine;

beforeAll(async () => {
  expect(existsSync(WASM), "run `pnpm build:wasm` first").toBe(true);
  engine = await createArchiveEngine(readFileSync(WASM));
});

const bytes = (text: string) => new TextEncoder().encode(text);
const blobBytes = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());

function pseudoRandom(length: number, seed = 7) {
  const out = new Uint8Array(length);
  let x = seed;
  for (let i = 0; i < length; i++) {
    x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
    out[i] = (i >> 10) % 3 ? x & 255 : "abcabd"[i % 6].charCodeAt(0);
  }
  return out;
}

interface Raw {
  name: string | Uint8Array;
  data: Uint8Array;
  method?: number;
  flags?: number;
  /** What the central directory says, when it should differ from the truth. */
  size?: number;
  compressedData?: Uint8Array;
  localName?: string;
  localFlags?: number;
  localMethod?: number;
  offset?: number;
  crc?: number;
}

/** Builds a ZIP by hand, so tests can make archives that lie. */
function handMade(entries: Raw[]) {
  const parts: Buffer[] = [], central: Buffer[] = [];
  let offset = 0;
  const offsets: number[] = [];
  for (const entry of entries) {
    const name = typeof entry.name === "string" ? Buffer.from(entry.name) : Buffer.from(entry.name);
    const localName = entry.localName === undefined ? name : Buffer.from(entry.localName);
    const body = Buffer.from(entry.compressedData ?? (entry.method === 8 ? deflateRawSync(entry.data) : entry.data));
    const crc = entry.crc ?? zlibCrc32(entry.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4);
    local.writeUInt16LE(entry.localFlags ?? entry.flags ?? 0, 6); local.writeUInt16LE(entry.localMethod ?? entry.method ?? 0, 8);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(body.length, 18); local.writeUInt32LE(entry.data.length, 22);
    local.writeUInt16LE(localName.length, 26);
    offsets.push(offset);
    parts.push(local, localName, body);
    const header = Buffer.alloc(46);
    header.writeUInt32LE(0x02014b50, 0); header.writeUInt16LE(20, 4); header.writeUInt16LE(20, 6);
    header.writeUInt16LE(entry.flags ?? 0, 8); header.writeUInt16LE(entry.method ?? 0, 10);
    header.writeUInt32LE(crc, 16); header.writeUInt32LE(body.length, 20); header.writeUInt32LE(entry.size ?? entry.data.length, 24);
    header.writeUInt16LE(name.length, 28); header.writeUInt32LE(entry.offset ?? offset, 42);
    central.push(header, name);
    offset += 30 + localName.length + body.length;
  }
  const centralBytes = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralBytes.length, 12); end.writeUInt32LE(offset, 16);
  return new Blob([...parts, centralBytes, end] as BlobPart[]);
}

async function failure(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(ZipError);
    return error as ZipError;
  }
  throw new Error("expected a ZipError");
}

describe("archive engine (C -> WASM): ZIP round trips", () => {
  const files = [
    { path: "notes/hello.txt", data: bytes("Hello, archive! ".repeat(500)) },
    { path: "empty.txt", data: new Uint8Array(0) },
    { path: "data/random.bin", data: pseudoRandom(700_000) },
    { path: "नमस्ते/फ़ाइल.txt", data: bytes("namaste") },
    { path: "photo.jpg", data: pseudoRandom(5000, 3) },
  ];

  for (const mode of ["smaller", "faster", "store"] as const) {
    it(`zips and extracts byte-identical files (${mode})`, async () => {
      const result = await engine.zip(files.map(({ path, data }) => ({ path, file: new Blob([data]), lastModified: Date.UTC(2024, 5, 1) })), mode);
      expect(result.before).toBe(files.reduce((total, file) => total + file.data.length, 0));
      const { entries } = await engine.list(result.blob);
      expect(entries.map((entry) => entry.name)).toEqual(files.map((file) => file.path));
      for (const [i, entry] of entries.entries()) {
        expect(entry.renamed || entry.duplicate || entry.damaged || entry.encrypted).toBe(false);
        expect(await blobBytes(await engine.extract(result.blob, entry))).toEqual(files[i].data);
      }
      const text = entries[0];
      if (mode === "store") expect(text.method).toBe(0);
      else expect(text.compressed).toBeLessThan(text.size / 10);
      // Already-compressed types are stored whatever the mode.
      expect(result.entries[4].stored).toBe(true);
      expect(entries[4].method).toBe(0);
    });
  }

  it("level 9 is at least as small as level 1, and other tools can inflate the output", async () => {
    const data = bytes(Array.from({ length: 4000 }, (_, i) => `line ${i % 97} of the file\n`).join(""));
    const small = await engine.zip([{ path: "a.txt", file: new Blob([data]) }], "smaller");
    const fast = await engine.zip([{ path: "a.txt", file: new Blob([data]) }], "faster");
    expect(small.entries[0].compressed).toBeLessThanOrEqual(fast.entries[0].compressed);
    // The deflate data starts after the 30-byte local header and the name.
    const zipBytes = await blobBytes(small.blob);
    const body = zipBytes.subarray(30 + 5, 30 + 5 + small.entries[0].compressed);
    expect(new Uint8Array(inflateRawSync(body))).toEqual(data);
  });

  it("reads archives made by other tools (zlib deflate, CP437 names)", async () => {
    const zip = handMade([
      { name: "plain.txt", data: bytes("x".repeat(10000)), method: 8 },
      { name: new Uint8Array([0x82, 0x74, 0x82, 0x2e, 0x74, 0x78, 0x74]), data: bytes("cp437") },
      { name: "日本語.txt", data: bytes("utf8"), flags: 0x0800 },
    ]);
    const { entries } = await engine.list(zip);
    expect(entries.map((entry) => entry.name)).toEqual(["plain.txt", "été.txt", "日本語.txt"]);
    expect(await (await engine.extract(zip, entries[0])).text()).toBe("x".repeat(10000));
  });

  it("stores files that deflate can't shrink, and keeps duplicate names apart", async () => {
    const noise = pseudoRandom(50_000, 99).map((byte) => byte ^ 0x5a);
    const result = await engine.zip([
      { path: "noise.bin", file: new Blob([noise]) },
      { path: "a.txt", file: new Blob(["one"]) },
      { path: "A.TXT", file: new Blob(["two"]) },
    ], "smaller");
    expect(result.entries.map((entry) => entry.name)).toEqual(["noise.bin", "a.txt", "A (2).TXT"]);
    const { entries } = await engine.list(result.blob);
    expect(await (await engine.extract(result.blob, entries[2])).text()).toBe("two");
  });

  it("handles more than 65,535 files (ZIP64 end records)", async () => {
    const inputs = Array.from({ length: 66_000 }, (_, i) => ({ path: `f/${i}.txt`, file: new Blob([String(i)]) }));
    const result = await engine.zip(inputs, "store");
    const listing = await engine.list(result.blob);
    expect(listing.zip64).toBe(true);
    expect(listing.entries).toHaveLength(66_000);
    expect(await (await engine.extract(result.blob, listing.entries[65_999])).text()).toBe("65999");
  }, 60000);
});

describe("archive engine: hostile archives", () => {
  it("cleans zip-slip names: .., absolute paths, drive letters and backslashes", async () => {
    const zip = handMade([
      { name: "../../../../etc/evil.txt", data: bytes("1") },
      { name: "/root/abs.txt", data: bytes("2") },
      { name: "C:\\Windows\\win.ini", data: bytes("3") },
      { name: "safe\\..\\..\\back.txt", data: bytes("4") },
      { name: "con.txt", data: bytes("5") },
    ]);
    const { entries } = await engine.list(zip);
    expect(entries.map((entry) => entry.name)).toEqual(["etc/evil.txt", "root/abs.txt", "Windows/win.ini", "safe/back.txt", "_con.txt"]);
    expect(entries.every((entry) => entry.renamed)).toBe(true);
    expect(await (await engine.extract(zip, entries[0])).text()).toBe("1");
    expect(engine.cleanName("a/../../b").name).toBe("a/b");
  });

  it("stops a zip bomb with a plain message, and never trusts the stored size", async () => {
    const zeros = new Uint8Array(64 * 1024 * 1024);
    const packed = deflateRawSync(zeros);
    const honest = handMade([{ name: "bomb.bin", data: zeros, method: 8, compressedData: packed }]);
    const [entry] = (await engine.list(honest)).entries;
    const error = await failure(engine.extract(honest, entry));
    expect(error.code).toBe(zipStatus.bomb);
    expect(error.message).toMatch(/zip bomb/);
    // The directory claims 1 KB: extraction stops there rather than making 64 MB.
    const lying = handMade([{ name: "bomb.bin", data: zeros, method: 8, compressedData: packed, size: 1024 }]);
    const [small] = (await engine.list(lying)).entries;
    expect((await failure(engine.extract(lying, small))).code).toBe(zipStatus.damaged);
    // A budget below the stored size stops before any work.
    expect((await failure(engine.extract(honest, entry, { budget: 1000 }))).code).toBe(zipStatus.tooBig);
  });

  it("refuses overlapping entries and local headers that disagree with the directory", async () => {
    const overlap = handMade([{ name: "a.txt", data: bytes("hello") }, { name: "b.txt", data: bytes("hello"), offset: 0 }]);
    const both = (await engine.list(overlap)).entries;
    expect(both.every((entry) => entry.damaged)).toBe(true);
    for (const entry of both) expect((await failure(engine.extract(overlap, entry))).code).toBe(zipStatus.damaged);

    for (const lie of [{ localName: "other.txt" }, { localMethod: 8 }, { crc: 1234 }]) {
      const zip = handMade([{ name: "a.txt", data: bytes("hello"), ...lie }]);
      const [entry] = (await engine.list(zip)).entries;
      const error = await failure(engine.extract(zip, entry));
      expect([zipStatus.damaged, zipStatus.crc]).toContain(error.code);
    }
  });

  it("explains password-protected entries and unsupported methods", async () => {
    const zip = handMade([
      { name: "secret.txt", data: bytes("x"), flags: 1 },
      { name: "bzip2.bin", data: bytes("x"), method: 12 },
    ]);
    const [secret, bzip] = (await engine.list(zip)).entries;
    expect(secret.encrypted).toBe(true);
    expect((await failure(engine.extract(zip, secret))).message).toBe("This ZIP is password-protected; Alloo can't open those yet.");
    expect(bzip.unsupported).toBe(true);
    expect((await failure(engine.extract(zip, bzip))).message).toMatch(/doesn't support/);
  });

  it("renames duplicate entries instead of overwriting", async () => {
    const zip = handMade([{ name: "a.txt", data: bytes("1") }, { name: "A.txt", data: bytes("2") }, { name: "a.txt", data: bytes("3") }]);
    const { entries } = await engine.list(zip);
    expect(entries.map((entry) => entry.name)).toEqual(["a.txt", "A (2).txt", "a (3).txt"]);
    expect(entries.map((entry) => entry.duplicate)).toEqual([false, true, true]);
    expect(await (await engine.extract(zip, entries[2])).text()).toBe("3");
  });

  it("fails cleanly on every cut-off copy of an archive", async () => {
    const { blob } = await engine.zip([
      { path: "a.txt", file: new Blob(["some text some text some text"]) },
      { path: "b/c.txt", file: new Blob(["more"]) },
    ], "smaller");
    const whole = await blobBytes(blob);
    for (let length = 0; length < whole.length; length++) {
      const cut = new Blob([whole.subarray(0, length)]);
      const error = await failure(engine.list(cut));
      expect(error.code).toBeLessThan(0);
    }
    // Damaged data inside: every changed byte either fails or still gives the right text.
    for (let at = 0; at < whole.length; at++) {
      const copy = whole.slice();
      copy[at] ^= 0x55;
      const zip = new Blob([copy]);
      let listing;
      try {
        listing = await engine.list(zip);
      } catch (error) {
        expect(error).toBeInstanceOf(ZipError);
        continue;
      }
      for (const entry of listing.entries) {
        try {
          const text = await (await engine.extract(zip, entry)).text();
          expect(["some text some text some text", "more"]).toContain(text);
        } catch (error) {
          expect(error).toBeInstanceOf(ZipError);
        }
      }
    }
  });

  it("says plainly when a file is not a ZIP", async () => {
    const error = await failure(engine.list(new Blob(["just some text, not an archive"])));
    expect(error.message).toMatch(/isn't a ZIP archive/);
  });
});

describe("archive engine: limits across a whole task", () => {
  const megabyte = 1024 * 1024;

  it("stops many small bombs early across files, handing over one file at a time", async () => {
    // 120 files of 1 MB of zeros: each passes the per-file check, but together they unpack to
    // about 1000 times the archive's size.
    const zeros = new Uint8Array(megabyte);
    const packed = deflateRawSync(zeros, { level: 9 });
    const zip = handMade(Array.from({ length: 120 }, (_, i) => ({ name: `part${i}.bin`, data: zeros, method: 8, compressedData: packed })));
    expect(zip.size).toBeLessThan(120 * megabyte / 500);
    const { entries } = await engine.list(zip);
    let handed = 0, bytesHanded = 0, holding = 0, most = 0, busy = false;
    const error = await failure(engine.extractEach(zip, entries, {
      onProgress: () => expect(busy).toBe(false),
      onFile: async (item) => {
        busy = true;
        holding++;
        most = Math.max(most, holding);
        handed++;
        if ("blob" in item) bytesHanded += item.blob.size;
        else throw new Error(`unexpected failure: ${item.error}`);
        await new Promise((resolve) => setTimeout(resolve, 0));
        holding--;
        busy = false;
      },
    }));
    expect(error.code).toBe(zipStatus.bomb);
    expect(error.message).toMatch(/^This ZIP would unpack to an unsafe size/);
    expect(handed).toBeGreaterThanOrEqual(60);
    expect(handed).toBeLessThanOrEqual(64);
    expect(bytesHanded).toBeLessThanOrEqual(64 * megabyte);
    // The next file was never handed over while the page still held the previous one.
    expect(most).toBe(1);
    // Each file alone is fine.
    expect((await engine.extract(zip, entries[119])).size).toBe(megabyte);
  });

  it("stops a task at its output budget with a plain message, keeping other errors per file", async () => {
    const zip = handMade([
      ...Array.from({ length: 2 }, (_, i) => ({ name: `r${i}.bin`, data: pseudoRandom(megabyte, i + 1) })),
      { name: "bad.bin", data: bytes("hello"), crc: 1234 },
      ...Array.from({ length: 3 }, (_, i) => ({ name: `s${i}.bin`, data: pseudoRandom(megabyte, i + 9) })),
    ]);
    const { entries } = await engine.list(zip);
    const seen: string[] = [];
    const error = await failure(engine.extractEach(zip, entries, {
      budget: 3.5 * megabyte,
      onFile: (item) => { seen.push("blob" in item ? `${item.entry.name}:${item.blob.size}` : `${item.entry.name}:error`); },
    }));
    expect(error.code).toBe(zipStatus.tooBig);
    expect(error.message).toMatch(/2 GB/);
    expect(error.message).toMatch(/fewer files/);
    expect(seen).toEqual([`r0.bin:${megabyte}`, `r1.bin:${megabyte}`, "bad.bin:error", `s0.bin:${megabyte}`]);
  });

  it("allows at most 2 GB per task, refusing larger entries before any work", async () => {
    expect(defaultBudget).toBe(2 * 1024 ** 3);
    const zip = handMade([{ name: "big.bin", data: bytes("x".repeat(1000)), method: 8, size: 3 * 1024 ** 3 }]);
    const [entry] = (await engine.list(zip)).entries;
    expect((await failure(engine.extract(zip, entry))).code).toBe(zipStatus.tooBig);
  });

  it("names the real entry limit", async () => {
    // A ZIP64 end record claiming 600,000 entries.
    const record = Buffer.alloc(56);
    record.writeUInt32LE(0x06064b50, 0); record.writeBigUInt64LE(44n, 4); record.writeUInt16LE(45, 12); record.writeUInt16LE(45, 14);
    record.writeBigUInt64LE(600_000n, 24); record.writeBigUInt64LE(600_000n, 32); record.writeBigUInt64LE(100n, 40);
    const locator = Buffer.alloc(20);
    locator.writeUInt32LE(0x07064b50, 0); locator.writeBigUInt64LE(100n, 8); locator.writeUInt32LE(1, 16);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(0xffff, 8); end.writeUInt16LE(0xffff, 10);
    end.writeUInt32LE(0xffffffff, 12); end.writeUInt32LE(0xffffffff, 16);
    const error = await failure(engine.list(new Blob([Buffer.alloc(100), record, locator, end] as BlobPart[])));
    expect(error.code).toBe(zipStatus.tooMany);
    expect(error.message).toMatch(/500,000/);
  });

  it("treats CON with spaces and COM¹–³ / LPT¹–³ as device names", () => {
    expect(engine.cleanName("CON .txt").name).toBe("_CON .txt");
    expect(engine.cleanName("docs/com¹.log").name).toBe("docs/_com¹.log");
    expect(engine.cleanName("LPT³").name).toBe("_LPT³");
    expect(engine.cleanName("COM¹0.txt").name).toBe("COM¹0.txt");
  });

  it("lists names the same way whatever the per-archive seed", async () => {
    const zip = handMade(Array.from({ length: 50 }, (_, i) => ({ name: i % 2 ? "same.txt" : `f${i}.txt`, data: bytes(String(i)) })));
    const first = (await engine.list(zip)).entries.map((entry) => entry.name);
    const second = (await engine.list(zip)).entries.map((entry) => entry.name);
    expect(second).toEqual(first);
    expect(new Set(first.map((name) => name.toLowerCase())).size).toBe(50);
  });
});

describe("archive helpers", () => {
  it("recognises already-compressed files", () => {
    expect(isAlreadyCompressed("holiday/IMG_1.JPG")).toBe(true);
    expect(isAlreadyCompressed("film.mp4")).toBe(true);
    expect(isAlreadyCompressed("backup.zip")).toBe(true);
    expect(isAlreadyCompressed("notes.txt")).toBe(false);
    expect(isAlreadyCompressed("jpg/readme")).toBe(false);
  });

  it("makes MS-DOS dates and unique names", () => {
    const value = dosDateTime(new Date(2024, 0, 31, 13, 45, 31).getTime());
    expect(value >>> 16).toBe(((2024 - 1980) << 9) | (1 << 5) | 31);
    expect(value & 0xffff).toBe((13 << 11) | (45 << 5) | 15);
    expect(dosDateTime(new Date(1970, 0, 1).getTime()) >>> 16).toBe((1 << 5) | 1);
    const taken = new Set<string>();
    expect(["a.txt", "A.TXT", "a.txt", "dir.v2/file"].map((name) => uniqueName(name, taken)))
      .toEqual(["a.txt", "A (2).TXT", "a (3).txt", "dir.v2/file"]);
  });
});
