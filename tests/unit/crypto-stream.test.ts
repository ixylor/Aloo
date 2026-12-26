import { describe, it, expect, beforeAll } from "vitest";
import { encryptBytes } from "../../apps/web/src/lib/crypto";
import {
  chunkCount, decryptFile, defaultIterations, encryptFile, headerLength, lockMessages, lockedFormat,
  maxNameBytes, nameBytes, openStream, readHeader, safeFileName, sealStream, sealedSize, unlockedName,
} from "../../apps/web/src/lib/crypto-stream";

const enc = (s: string) => new TextEncoder().encode(s);
const bytesOf = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());
const pattern = (n: number) => Uint8Array.from({ length: n }, (_, i) => (i * 31 + 7) & 255);
const chunkSize = 1024;
const stride = chunkSize + 16;
const password = "correct horse battery";

/** 5000 bytes in chunks of 1024: four full chunks and a final one of 904 bytes. */
let sealed: Uint8Array<ArrayBuffer>;
const plain = pattern(5000);
const copy = () => Uint8Array.from(sealed);
const open = (data: Uint8Array<ArrayBuffer>, pw = password) => openStream(new Blob([data]), pw);
const view = (data: Uint8Array) => new DataView(data.buffer, data.byteOffset);

beforeAll(async () => {
  sealed = await bytesOf(await sealStream(new Blob([plain]), password, { chunkSize }));
});

describe("ALLOO2 streaming format: layout", () => {
  it("writes the header fields in order, big-endian", () => {
    expect(new TextDecoder().decode(sealed.subarray(0, 6))).toBe("ALLOO2");
    expect(sealed[6]).toBe(1);
    expect(view(sealed).getUint32(7)).toBeGreaterThanOrEqual(600_000);
    expect(view(sealed).getUint32(35)).toBe(chunkSize);
    expect(view(sealed).getBigUint64(39)).toBe(5000n);
    expect(headerLength).toBe(47);
    expect(sealed.length).toBe(47 + 5000 + 5 * 16);
    expect(sealedSize(5000, chunkSize)).toBe(sealed.length);
    const header = readHeader(sealed);
    expect(header.salt.length).toBe(16);
    expect(header.noncePrefix.length).toBe(8);
    expect(header.iterations).toBe(defaultIterations);
  });

  it("round-trips sizes around chunk edges, and an empty stream is one empty final chunk", async () => {
    expect(chunkCount(0, chunkSize)).toBe(1);
    for (const size of [0, 1, 1023, 1024, 1025, 2048]) {
      const data = pattern(size);
      const locked = await sealStream(new Blob([data]), "pw", { chunkSize });
      expect(locked.size, `size ${size}`).toBe(47 + size + chunkCount(size, chunkSize) * 16);
      expect(await bytesOf(await openStream(locked, "pw")), `size ${size}`).toEqual(data);
    }
  });

  it("round-trips the default 1 MiB chunks", async () => {
    const data = pattern(1024 * 1024 + 3);
    const locked = await sealStream(new Blob([data]), "pw");
    expect(view(await bytesOf(locked.slice(0, 47))).getUint32(35)).toBe(1024 * 1024);
    expect(await bytesOf(await openStream(locked, "pw"))).toEqual(data);
  });

  it("uses a fresh salt and nonce prefix for every file", async () => {
    const a = await bytesOf(await sealStream(new Blob([enc("x")]), "pw"));
    const b = await bytesOf(await sealStream(new Blob([enc("x")]), "pw"));
    expect(Buffer.from(a.subarray(11, 35)).equals(Buffer.from(b.subarray(11, 35)))).toBe(false);
  });

  it("refuses to make new files with fewer than 600,000 rounds", async () => {
    await expect(sealStream(new Blob([enc("x")]), "pw", { iterations: 1000 })).rejects.toThrow(/600,000/);
  });

  it("normalises passwords (NFC)", async () => {
    const locked = await sealStream(new Blob([enc("hello")]), "café");
    expect(new TextDecoder().decode(await bytesOf(await openStream(locked, "cafe\u0301")))).toBe("hello");
  });

  it("opens the sample file", async () => {
    expect(await bytesOf(await open(sealed))).toEqual(plain);
  });
});

describe("ALLOO2 streaming format: every change is caught", () => {
  it("wrong password fails on the first chunk with a plain message", async () => {
    await expect(open(sealed, "wrong")).rejects.toThrow(lockMessages.password);
    expect(lockMessages.password).toBe("That password doesn't open this file.");
  });

  it("a missing final chunk is caught", async () => {
    await expect(open(sealed.slice(0, 47 + 4 * stride))).rejects.toThrow(lockMessages.damaged);
  });

  it("a missing final chunk with the length rewritten to match is caught", async () => {
    const cut = sealed.slice(0, 47 + 4 * stride);
    view(cut).setBigUint64(39, 4096n);
    await expect(open(cut)).rejects.toThrow();
  });

  it("a few bytes cut from the end are caught", async () => {
    await expect(open(sealed.slice(0, sealed.length - 3))).rejects.toThrow(lockMessages.damaged);
  });

  it("extra bytes after the end are caught", async () => {
    await expect(open(new Uint8Array([...sealed, 0]))).rejects.toThrow(lockMessages.damaged);
  });

  it("chunks swapped around are caught", async () => {
    const swapped = copy();
    swapped.set(sealed.subarray(47 + 1 * stride, 47 + 2 * stride), 47 + 2 * stride);
    swapped.set(sealed.subarray(47 + 2 * stride, 47 + 3 * stride), 47 + 1 * stride);
    await expect(open(swapped)).rejects.toThrow(lockMessages.damaged);
  });

  it("a chunk repeated in place of another is caught", async () => {
    const repeated = copy();
    repeated.set(sealed.subarray(47 + 1 * stride, 47 + 2 * stride), 47 + 3 * stride);
    await expect(open(repeated)).rejects.toThrow(lockMessages.damaged);
  });

  it("a changed byte in a middle chunk is caught", async () => {
    const changed = copy();
    changed[47 + 2 * stride + 100] ^= 1;
    await expect(open(changed)).rejects.toThrow(lockMessages.damaged);
  });

  it("a changed tag on the final chunk is caught", async () => {
    const changed = copy();
    changed[changed.length - 1] ^= 1;
    await expect(open(changed)).rejects.toThrow(lockMessages.damaged);
  });

  it("a changed byte in any header field is caught", async () => {
    // Version, iterations, salt, nonce prefix, chunk size, length.
    for (const offset of [6, 10, 11, 26, 27, 34, 38, 46]) {
      const changed = copy();
      changed[offset] ^= 1;
      await expect(open(changed), `header byte ${offset}`).rejects.toThrow();
    }
  });

  it("caps iterations and chunk size read from a header before doing any work", async () => {
    const tooMany = copy();
    view(tooMany).setUint32(7, 10_000_001);
    await expect(open(tooMany)).rejects.toThrow(lockMessages.unsupported);
    const zero = copy();
    view(zero).setUint32(7, 0);
    await expect(open(zero)).rejects.toThrow(lockMessages.unsupported);
    const huge = copy();
    view(huge).setUint32(35, 16 * 1024 * 1024 + 1);
    await expect(open(huge)).rejects.toThrow(lockMessages.unsupported);
    const tiny = copy();
    view(tiny).setUint32(35, 0);
    await expect(open(tiny)).rejects.toThrow(lockMessages.unsupported);
    const long = copy();
    view(long).setBigUint64(39, 2n ** 60n);
    await expect(open(long)).rejects.toThrow(lockMessages.damaged);
  });

  it("a newer version is explained", async () => {
    const newer = copy();
    newer[6] = 2;
    await expect(open(newer)).rejects.toThrow(lockMessages.newer);
  });

  it("files that are not locked with Alloo are recognised", async () => {
    await expect(open(enc("just some text, not locked at all"))).rejects.toThrow(lockMessages.notAlloo);
    await expect(open(enc("ALLOO2"))).rejects.toThrow(lockMessages.damaged);
    await expect(decryptFile(new Blob([enc("hello")]), "pw")).rejects.toThrow(lockMessages.notAlloo);
    await expect(decryptFile(new Blob([]), "pw")).rejects.toThrow(lockMessages.notAlloo);
    expect(lockedFormat(enc("ALLOO2..."))).toBe("v2");
    expect(lockedFormat(enc("ALLOO1..."))).toBe("v1");
    expect(lockedFormat(enc("PK\x03\x04"))).toBeUndefined();
  });
});

describe("locking files with their name inside", () => {
  it("round-trips a file and its name; the name is not stored in the clear", async () => {
    const locked = await encryptFile(new Blob([enc("top secret")]), "bank statement.pdf", password);
    const raw = Buffer.from(await bytesOf(locked));
    expect(raw.includes(Buffer.from("bank statement"))).toBe(false);
    expect(raw.includes(Buffer.from("top secret"))).toBe(false);
    const unlocked = await decryptFile(locked, password);
    expect(unlocked.name).toBe("bank statement.pdf");
    expect(new TextDecoder().decode(await bytesOf(unlocked.blob))).toBe("top secret");
  });

  it("starts the first chunk with a u16 name length and the UTF-8 name", async () => {
    const locked = await encryptFile(new Blob([enc("abc")]), "é.txt", password);
    const stream = await bytesOf(await openStream(locked, password));
    expect(Array.from(stream.subarray(0, 2))).toEqual([0, 6]);
    expect(new TextDecoder().decode(stream.subarray(2, 8))).toBe("é.txt");
    expect(new TextDecoder().decode(stream.subarray(8))).toBe("abc");
  });

  it("round-trips an empty file", async () => {
    const unlocked = await decryptFile(await encryptFile(new Blob([]), "empty.txt", "pw"), "pw");
    expect(unlocked.name).toBe("empty.txt");
    expect(unlocked.blob.size).toBe(0);
  });

  it("wrong password gives the plain message", async () => {
    const locked = await encryptFile(new Blob([enc("x")]), "a.txt", "right");
    await expect(decryptFile(locked, "wrong")).rejects.toThrow("That password doesn't open this file.");
  });

  it("cuts long names to 255 bytes, keeping the extension", () => {
    const long = "ä".repeat(300) + ".docx";
    const bytes = nameBytes(long);
    expect(bytes.length).toBeLessThanOrEqual(maxNameBytes);
    const name = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    expect(name.endsWith(".docx")).toBe(true);
    expect(nameBytes("short.txt").length).toBe(9);
  });

  it("makes stored names safe to save", () => {
    expect(safeFileName("../../etc/passwd")).toBe("_.._etc_passwd");
    expect(safeFileName("C:\\Windows\\evil.exe")).toBe("C__Windows_evil.exe");
    expect(safeFileName("photo\u202Egpj.exe")).toBe("photo_gpj.exe");
    expect(safeFileName("a\u0000b\nc.txt")).toBe("a_b_c.txt");
    expect(safeFileName("CON.txt")).toBe("_CON.txt");
    expect(safeFileName(" .. ")).toBe("unlocked-file");
    expect(safeFileName("")).toBe("unlocked-file");
    expect(safeFileName("report.pdf")).toBe("report.pdf");
  });

  it("sanitises the stored name on the way out", async () => {
    const locked = await encryptFile(new Blob([enc("x")]), "../secret\u202Etxt.exe", "pw");
    expect((await decryptFile(locked, "pw")).name).toBe("_secret_txt.exe");
  });

  it("still opens old ALLOO1 files", async () => {
    const old = await encryptBytes(enc("older secret"), password);
    const unlocked = await decryptFile(new Blob([old]), password);
    expect(unlocked.name).toBeUndefined();
    expect(new TextDecoder().decode(await bytesOf(unlocked.blob))).toBe("older secret");
    await expect(decryptFile(new Blob([old]), "wrong")).rejects.toThrow(lockMessages.password);
    const damaged = Uint8Array.from(old);
    damaged[damaged.length - 1] ^= 1;
    await expect(decryptFile(new Blob([damaged]), password)).rejects.toThrow();
    expect(unlockedName("note.txt.alloo")).toBe("note.txt");
    expect(unlockedName("mystery.bin")).toBe("unlocked-mystery.bin");
  });

  it("reports progress and stops when cancelled", async () => {
    const seen: number[] = [];
    const locked = await encryptFile(new Blob([pattern(3000)]), "p.bin", "pw", { chunkSize, onProgress: (v) => seen.push(v) });
    expect(seen.at(-1)).toBe(1);
    expect(seen.length).toBe(3);
    const controller = new AbortController();
    controller.abort();
    await expect(decryptFile(locked, "pw", { signal: controller.signal })).rejects.toThrow();
  });
});
