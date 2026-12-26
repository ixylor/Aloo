import { describe, it, expect, beforeAll } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { createBinaryEngine } from "../../engines/binary/js/binary";
import { compareHash, guessHash, normalizeHash, speed } from "../../apps/web/src/lib/checksum";

const WASM = "engines/binary/build/binary.wasm";
const enc = (s: string) => new TextEncoder().encode(s);

let eng: Awaited<ReturnType<typeof createBinaryEngine>>;

beforeAll(async () => {
  expect(existsSync(WASM), "run `pnpm build:wasm` first").toBe(true);
  eng = await createBinaryEngine(readFileSync(WASM));
});

const m448 = "abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq";
const m896 = "abcdefghbcdefghicdefghijdefghijkefghijklfghijklmghijklmnhijklmnoijklmnopjklmnopqklmnopqrlmnopqrsmnopqrstnopqrstu";

describe("binary engine (C -> WASM): SHA-256 and SHA-512 (FIPS 180-4 vectors)", () => {
  it("SHA-256", () => {
    expect(eng.sha256(enc(""))).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    expect(eng.sha256(enc("abc"))).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(eng.sha256(enc(m448))).toBe("248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1");
    expect(eng.sha256(enc(m896))).toBe("cf5b16a778af8380036ce59e7b0492370b249b11e8f07a51afac45037afee9d1");
    expect(eng.sha256(new Uint8Array(1_000_000).fill(0x61))).toBe("cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0");
    expect(eng.sha256(enc("123456789"))).toBe("15e2b0d3c33891ebb0f1ef609ec419420c20e320ce94c65fbc8c3312448eb225");
  });

  it("SHA-512", () => {
    expect(eng.sha512(enc(""))).toBe("cf83e1357eefb8bdf1542850d66d8007d620e4050b5715dc83f4a921d36ce9ce47d0d13c5d85f2b0ff8318d2877eec2f63b931bd47417a81a538327af927da3e");
    expect(eng.sha512(enc("abc"))).toBe("ddaf35a193617abacc417349ae20413112e6fa4e89a97ea20a9eeee64b55d39a2192992a274fc1a836ba3c23a3feebbd454d4423643ce80e2a9ac94fa54ca49f");
    expect(eng.sha512(enc(m448))).toBe("204a8fc6dda82f0a0ced7beb8e08a41657c16ef468b228a8279be331a703c33596fd15c13b1b07f9aa1d3bea57789ca031ad85c7a71dd70354ec631238ca3445");
    expect(eng.sha512(enc(m896))).toBe("8e959b75dae313da8cf4f72814fc143f8f7779c6eb9f7fa17299aeadb6889018501d289e4900f7e4331b99dec4b5433ac7d329eeb6dd26545e96e55b874be909");
    expect(eng.sha512(new Uint8Array(1_000_000).fill(0x61))).toBe("e718483d0ce769644e2e42c7bc15b4638e1f98b13b2044285632a803afa973ebde0ff244877ea60a4cb0432ce577c31beb009c5c2c49aa2e4eadb217ad8cc09b");
  });

  it("streams all hashes at once over uneven pieces larger than one chunk", () => {
    const big = new Uint8Array(8 * 1024 * 1024 * 2 + 777);
    for (let i = 0; i < big.length; i++) big[i] = (i * 131 + (i >>> 9)) & 0xff;
    const hasher = eng.createHasher(["crc32", "sha256", "sha512"]);
    for (const [start, end] of [[0, 1], [1, 65], [65, 5_000_000], [5_000_000, 9_000_001], [9_000_001, big.length]]) {
      hasher.update(big.subarray(start, end));
    }
    const result = hasher.digest();
    hasher.dispose();
    expect(result.sha256).toBe(createHash("sha256").update(big).digest("hex"));
    expect(result.sha512).toBe(createHash("sha512").update(big).digest("hex"));
    expect(result.crc32).toBe(eng.crc32(big).toString(16).padStart(8, "0"));
  });

  it("only makes the hashes asked for, restarts after digest, and frees its memory", () => {
    const before = eng.memoryBytes();
    for (let round = 0; round < 50; round++) {
      const hasher = eng.createHasher(["crc32"]);
      hasher.update(enc("123456789"));
      expect(hasher.digest()).toEqual({ crc32: "cbf43926" });
      hasher.update(enc("123456789"));
      expect(hasher.digest()).toEqual({ crc32: "cbf43926" });
      hasher.dispose();
      expect(() => hasher.update(enc("x"))).toThrow();
    }
    const hasher = eng.createHasher(["sha256"]);
    expect(hasher.digest()).toEqual({ sha256: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855" });
    hasher.dispose();
    expect(eng.memoryBytes()).toBeLessThanOrEqual(Math.max(before, 32 * 1024 * 1024));
  });
});

describe("checksum values", () => {
  const sha256 = "15e2b0d3c33891ebb0f1ef609ec419420c20e320ce94c65fbc8c3312448eb225";

  it("ignores case and spaces", () => {
    expect(normalizeHash(" CBF4 3926\n")).toBe("cbf43926");
  });

  it("recognises the checksum from the length", () => {
    expect(guessHash("CBF43926")).toBe("crc32");
    expect(guessHash("a".repeat(40))).toBe("sha1");
    expect(guessHash(sha256.toUpperCase())).toBe("sha256");
    expect(guessHash("0".repeat(128))).toBe("sha512");
    expect(guessHash("abc")).toBeUndefined();
    expect(guessHash("z".repeat(64))).toBeUndefined();
    expect(guessHash("")).toBeUndefined();
  });

  it("compares with the matching result", () => {
    const results = { crc32: "cbf43926", sha256 };
    expect(compareHash(sha256.toUpperCase().replace(/(.{8})/g, "$1 "), results)).toEqual({ state: "match", name: "sha256" });
    expect(compareHash("cbf43927", results)).toEqual({ state: "different", name: "crc32" });
    expect(compareHash("0".repeat(128), results)).toEqual({ state: "missing", name: "sha512" });
    expect(compareHash("hello", results)).toEqual({ state: "unknown" });
  });

  it("reports speed in MB per second", () => {
    expect(speed(200 * 1024 * 1024, 2000)).toBe(100);
    expect(speed(5, 0)).toBe(0);
  });
});
