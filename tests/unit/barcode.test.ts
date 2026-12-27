import { describe, it, expect } from "vitest";
import { barcodeSvg, makeBarcode, type BarcodeKind } from "../../apps/web/src/lib/barcode";

function modulesOf(kind: BarcodeKind, text: string) {
  const code = makeBarcode(kind, text);
  if (!code.ok) throw new Error(code.message);
  return code.modules;
}
function problem(kind: BarcodeKind, text: string) {
  const code = makeBarcode(kind, text);
  return code.ok ? "" : code.message;
}

// Bar and space widths for Code 128 values 0 to 105, from the published standard.
const widths = `212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132
122231 113222 123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211
212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123
113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 314111 221411
431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111
241112 134111 111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341
131141 114113 114311 411113 411311 113141 114131 311141 411131 211412 211214 211232`.split(/\s+/);
const bits = (pattern: string) => [...pattern].map((width, i) => (i % 2 ? "0" : "1").repeat(Number(width))).join("");
const values = new Map(widths.map((pattern, value) => [bits(pattern), value]));
const stop = bits("2331112");

/** Reads Code 128 bars back to text, checking the start, check and stop symbols. */
function readCode128(modules: string) {
  expect(modules.endsWith(stop)).toBe(true);
  const body = modules.slice(0, -stop.length);
  expect(body.length % 11).toBe(0);
  const symbols = body.match(/.{11}/g)!.map((symbol) => {
    expect(values.has(symbol), symbol).toBe(true);
    return values.get(symbol)!;
  });
  const check = symbols.pop()!;
  expect(symbols.reduce((sum, value, i) => sum + value * Math.max(1, i), 0) % 103).toBe(check);
  let set = symbols[0];
  expect([104, 105]).toContain(set);
  let text = "";
  for (const value of symbols.slice(1)) {
    if (set === 105) {
      if (value === 100) set = 104;
      else { expect(value).toBeLessThan(100); text += String(value).padStart(2, "0"); }
    } else if (value === 99) set = 105;
    else { expect(value).toBeLessThan(95); text += String.fromCharCode(value + 32); }
  }
  return { text, symbols: symbols.length };
}

const right = ["1110010", "1100110", "1101100", "1000010", "1011100", "1001110", "1010000", "1000100", "1001000", "1110100"];
const left = right.map((code) => [...code].map((bit) => (bit === "1" ? "0" : "1")).join(""));
const even = right.map((code) => [...code].reverse().join(""));
const firstDigit = ["LLLLLL", "LLGLGG", "LLGGLG", "LLGGGL", "LGLLGG", "LGGLLG", "LGGGLL", "LGLGLG", "LGLGGL", "LGGLGL"];

/** Reads EAN-13 bars back to 13 digits. UPC-A is EAN-13 with a leading 0. */
function readEan13(modules: string) {
  expect(modules).toMatch(/^101[01]{42}01010[01]{42}101$/);
  let pattern = "";
  const start = modules.slice(3, 45).match(/.{7}/g)!.map((code) => {
    const plain = left.indexOf(code);
    pattern += plain >= 0 ? "L" : "G";
    return plain >= 0 ? plain : even.indexOf(code);
  });
  const end = modules.slice(50, 92).match(/.{7}/g)!.map((code) => right.indexOf(code));
  return [firstDigit.indexOf(pattern), ...start, ...end].join("");
}

describe("Code 128", () => {
  it("matches a known encoding", () => {
    expect(modulesOf("code128", "A")).toBe("11010010000" + "10100011000" + "10001011000" + "1100011101011");
  });

  it("reads back every printable character", () => {
    for (let code = 32; code < 127; code++) {
      const text = `x${String.fromCharCode(code)}y`;
      expect(readCode128(modulesOf("code128", text)).text).toBe(text);
    }
  });

  it("packs long runs of digits two to a symbol, and reads back mixed text", () => {
    expect(readCode128(modulesOf("code128", "12345678"))).toEqual({ text: "12345678", symbols: 5 });
    for (const text of ["1", "12", "123", "12345", "ABC-123456", "123456ABC", "A1234567B", "Order 00012345/7", "PJJ123C", "9".repeat(79)]) {
      expect(readCode128(modulesOf("code128", text)).text).toBe(text);
    }
    // 7 digits: never longer than one symbol per character.
    expect(readCode128(modulesOf("code128", "1234567")).symbols).toBeLessThan(8);
  });

  it("says what is wrong", () => {
    expect(problem("code128", "नमस्ते")).toMatch(/English letters, numbers and common symbols/);
    expect(problem("code128", "a\tb")).toMatch(/English letters, numbers and common symbols/);
    expect(problem("code128", "x".repeat(81))).toMatch(/80 characters/);
    expect(makeBarcode("code128", "x".repeat(80)).ok).toBe(true);
  });
});

describe("EAN-13 and UPC-A", () => {
  it("reads back known product numbers", () => {
    for (const text of ["4006381333931", "5901234123457", "9780306406157", "8901030865275".slice(0, 12)]) {
      const code = makeBarcode("ean13", text);
      if (!code.ok) throw new Error(code.message);
      expect(readEan13(code.modules)).toBe(code.text);
      expect(code.text.startsWith(text)).toBe(true);
      expect(code.modules).toHaveLength(95);
    }
    expect(readEan13(modulesOf("upca", "036000291452"))).toBe("0036000291452");
  });

  it("covers every first digit", () => {
    for (let first = 0; first < 10; first++) {
      const code = makeBarcode("ean13", `${first}12345678901`);
      if (!code.ok) throw new Error(code.message);
      expect(readEan13(code.modules)).toBe(code.text);
    }
  });

  it("adds a missing check digit", () => {
    expect(makeBarcode("ean13", "400638133393")).toMatchObject({ ok: true, text: "4006381333931" });
    expect(makeBarcode("upca", "03600029145")).toMatchObject({ ok: true, text: "036000291452" });
  });

  it("allows spaces and hyphens between digits", () => {
    expect(makeBarcode("ean13", " 978-0-306-40615-7 ")).toMatchObject({ ok: true, text: "9780306406157" });
  });

  it("says what is wrong", () => {
    expect(problem("ean13", "4006381333932")).toBe("The last digit should be 1. Check the number, or leave the last digit out.");
    expect(problem("upca", "036000291453")).toBe("The last digit should be 2. Check the number, or leave the last digit out.");
    expect(problem("ean13", "12345")).toMatch(/12 or 13 digits/);
    expect(problem("upca", "1234567890123")).toMatch(/11 or 12 digits/);
    expect(problem("ean13", "40063813339AB")).toMatch(/only digits/i);
  });
});

describe("barcodeSvg", () => {
  it("is a standalone black on white picture with clear space on both sides", () => {
    const code = makeBarcode("code128", "A<&>");
    if (!code.ok) throw new Error(code.message);
    const svg = barcodeSvg(code);
    expect(svg).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 /);
    expect(Number(svg.match(/viewBox="0 0 (\d+) /)![1])).toBe(code.modules.length + 22);
    expect(svg).toContain('fill="#fff"');
    expect(svg).toContain("A&lt;&amp;&gt;");
    // The first bar starts after the clear space.
    expect(svg).toMatch(/ d="M11 /);
    expect(barcodeSvg(code, false)).not.toContain("<text");
  });
});
