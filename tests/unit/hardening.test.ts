import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { runTask } from "../../packages/worker-runtime/src/index";
import { csvToJson } from "../../apps/web/src/lib/text";
import { encryptBytes, decryptBytes } from "../../apps/web/src/lib/crypto";
import { createBinaryEngine } from "../../engines/binary/js/binary";

const enc = (s: string) => new TextEncoder().encode(s);

describe("worker runtime: a crashed worker does not hang the page", () => {
  it("rejects pending tasks when the worker reports an error", async () => {
    const port = Object.assign(new EventTarget(), { postMessage() {} });
    const p = runTask(port as any, "anything", null);
    port.dispatchEvent(new Event("error"));
    await expect(p).rejects.toThrow(/stopped|crash|fail|error/i);
  });
  it("rejects pending tasks on messageerror", async () => {
    const port = Object.assign(new EventTarget(), { postMessage() {} });
    const p = runTask(port as any, "anything", null);
    port.dispatchEvent(new Event("messageerror"));
    await expect(p).rejects.toThrow();
  });
});

describe("CSV: blank lines are not records", () => {
  it("skips empty lines in the middle and at the end", () => {
    expect(JSON.parse(csvToJson("a,b\n1,2\n\n3,4\n\n"))).toEqual([{ a: "1", b: "2" }, { a: "3", b: "4" }]);
  });
});

describe("encryption format v1 is future-proof", () => {
  it("stores the PBKDF2 iteration count in the header (big-endian u32 after the magic)", async () => {
    const sealed = await encryptBytes(enc("x"), "pw");
    const iters = new DataView(sealed.buffer, sealed.byteOffset).getUint32(6);
    expect(iters).toBeGreaterThanOrEqual(310000);
  });
  it("normalizes passwords (NFC) so the same password works on every device", async () => {
    const composed = "café", decomposed = "cafe\u0301";
    const sealed = await encryptBytes(enc("hello"), composed);
    expect(new TextDecoder().decode(await decryptBytes(sealed, decomposed))).toBe("hello");
  });
});

describe("binary engine: memory is reused, not leaked", () => {
  it("accepts a plain ArrayBuffer-like from another realm", async () => {
    const eng = await createBinaryEngine(new Uint8Array(readFileSync("engines/binary/build/binary.wasm")));
    expect(eng.crc32(enc("123456789"))).toBe(0xcbf43926);
  });
  it("does not grow WASM memory under a fragmenting alloc/free pattern", async () => {
    const eng = await createBinaryEngine(readFileSync("engines/binary/build/binary.wasm"));
    const sizes = [1, 3, 2, 5, 1, 4].map((m) => m * 1024 * 1024);
    for (const n of sizes) eng.compare(new Uint8Array(n), new Uint8Array(n >> 1));
    const before = eng.memoryBytes();
    for (let i = 0; i < 200; i++) { const n = sizes[i % sizes.length]; eng.compare(new Uint8Array(n), new Uint8Array(n >> 1)); }
    expect(eng.memoryBytes()).toBe(before);
  });
});
