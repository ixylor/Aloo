import { describe, it, expect, beforeAll } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { createQrEngine, eccLevels, qrInputMax, type QrEngine } from "../../engines/qr/js/qr";
import { readQr } from "./qr-reader";

const WASM = "engines/qr/build/qr.wasm";
let qr: QrEngine;

beforeAll(async () => {
  expect(existsSync(WASM), "run `pnpm build:wasm` first").toBe(true);
  qr = await createQrEngine(readFileSync(WASM));
});

describe("QR engine (C -> WASM)", () => {
  const samples = [
    "https://example.com",
    "HELLO WORLD",
    "0123456789012345",
    "नमस्ते, Alloo! ✓",
    "WIFI:T:WPA;S:Home;P:pa;ss\\;word;;",
    "a\0b",
    "x".repeat(180),
  ];

  for (const text of samples) {
    // The reader handles versions 1–10; long text is only read at the lower levels.
    for (const ecc of text.length > 100 ? eccLevels.slice(0, 2) : eccLevels) {
      it(`round-trips ${JSON.stringify(text.slice(0, 24))} at ${ecc}`, () => {
        const code = qr.encode(text, ecc)!;
        expect(code).not.toBeNull();
        expect(code.modules).toHaveLength(code.size * code.size);
        const read = readQr(code.size, code.modules);
        expect(read.text).toBe(text);
        // The engine may raise the level when it costs no extra size, never lower it.
        expect(eccLevels.indexOf(read.level)).toBeGreaterThanOrEqual(eccLevels.indexOf(ecc));
      });
    }
  }

  it("picks the smallest code: 21 modules for HELLO WORLD at quartile", () => {
    expect(qr.encode("HELLO WORLD", "quartile")!.size).toBe(21);
    expect(qr.encode("x".repeat(180), "low")!.size).toBe(49);
  });

  it("is deterministic", () => {
    expect(qr.encode("https://example.com")!.modules).toEqual(qr.encode("https://example.com")!.modules);
  });

  it("fits the largest text and fails cleanly when the text is too long", () => {
    expect(qr.encode("a".repeat(qrInputMax), "low")!.size).toBe(177);
    expect(qr.encode("a".repeat(qrInputMax), "high")).toBeNull();
    expect(qr.encode("a".repeat(qrInputMax + 1), "low")).toBeNull();
    expect(qr.encode("€".repeat(1000), "low")).toBeNull();
    // Still works after a failure.
    expect(readQr(...(({ size, modules }) => [size, modules] as const)(qr.encode("ok")!)).text).toBe("ok");
  });

  it("rejects an unknown level", () => {
    expect(() => qr.encode("a", "best" as never)).toThrow();
  });
});
