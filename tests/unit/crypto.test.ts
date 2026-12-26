import { describe, it, expect } from "vitest";
import { encryptBytes, decryptBytes, hashHex } from "../../apps/web/src/lib/crypto";

const enc = (s: string) => new TextEncoder().encode(s);

describe("file encryption (AES-GCM + PBKDF2 via Web Crypto)", () => {
  it("round-trips", async () => {
    const data = enc("secret document contents");
    const sealed = await encryptBytes(data, "correct horse");
    expect(new TextDecoder().decode(sealed.slice(0, 6))).toBe("ALLOO1");
    expect(sealed.length).toBeGreaterThan(data.length + 6 + 16 + 12);
    const opened = await decryptBytes(sealed, "correct horse");
    expect(new TextDecoder().decode(opened)).toBe("secret document contents");
  });
  it("uses a fresh salt and IV every time", async () => {
    const a = await encryptBytes(enc("x"), "pw"), b = await encryptBytes(enc("x"), "pw");
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(false);
  });
  it("rejects a wrong password with a friendly error", async () => {
    const sealed = await encryptBytes(enc("x"), "right");
    await expect(decryptBytes(sealed, "wrong")).rejects.toThrow(/password/i);
  });
  it("rejects files that are not Alloo-encrypted or were tampered with", async () => {
    await expect(decryptBytes(enc("not encrypted at all, nope"), "pw")).rejects.toThrow(/not an alloo/i);
    const sealed = await encryptBytes(enc("hello"), "pw");
    sealed[sealed.length - 1] ^= 1;
    await expect(decryptBytes(sealed, "pw")).rejects.toThrow();
  });
});

describe("hashHex", () => {
  it("matches known SHA vectors", async () => {
    expect(await hashHex("SHA-256", enc("abc"))).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(await hashHex("SHA-1", enc("abc"))).toBe("a9993e364706816aba3e25717850c26c9cd0d89d");
    expect((await hashHex("SHA-512", enc(""))).slice(0, 16)).toBe("cf83e1357eefb8bd");
  });
});
