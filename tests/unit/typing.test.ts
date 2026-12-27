import { describe, it, expect } from "vitest";
import { inscriptText, passages, typingResult } from "../../apps/web/src/lib/typing";

const passage = "the cat sat on the mat";

describe("typing speed and mistakes", () => {
  it("counts five characters as one word", () => {
    const result = typingResult({ passage, typed: passage, seconds: 60 });
    expect(result).toMatchObject({ characters: 22, mistakes: 0, correct: 6, accuracy: 100 });
    expect(result.speed).toBeCloseTo(4.4);
    expect(result.net).toBeCloseTo(4.4);
    expect(typingResult({ passage, typed: passage, seconds: 30 }).speed).toBeCloseTo(8.8);
  });

  it("counts a wrong, missing or extra word once, without marking everything after it wrong", () => {
    for (const typed of ["the dog sat on the mat", "the cat on the mat", "the cat sat sat on the mat"]) {
      expect(typingResult({ passage, typed, seconds: 60 }).mistakes, typed).toBe(1);
    }
    const missing = typingResult({ passage, typed: "the cat on the mat", seconds: 60 });
    expect(missing.correct).toBe(5);
    expect(missing.accuracy).toBeCloseTo(5 / 6 * 100);
    expect(missing.net).toBeCloseTo(18 / 5 - 1);
    expect(typingResult({ passage, typed: "The cat, sat", seconds: 60 }).mistakes).toBe(2);
  });

  it("does not punish what was not reached, or a word cut off by the clock", () => {
    expect(typingResult({ passage, typed: "the cat", seconds: 60 }).mistakes).toBe(0);
    expect(typingResult({ passage, typed: "the cat sa", seconds: 60 })).toMatchObject({ mistakes: 0, correct: 2 });
    expect(typingResult({ passage, typed: "the cat sa ", seconds: 60 }).mistakes).toBe(1);
  });

  it("never gives a speed below zero, and copes with nothing typed", () => {
    expect(typingResult({ passage, typed: "", seconds: 60 })).toMatchObject({ characters: 0, speed: 0, net: 0, mistakes: 0, accuracy: 0 });
    expect(typingResult({ passage, typed: "x y z", seconds: 60 }).net).toBe(0);
    expect(typingResult({ passage, typed: "the", seconds: 0 }).speed).toBe(0);
  });

  it("treats the two ways of writing a dotted Hindi letter as the same, and ignores line breaks and extra spaces", () => {
    expect(typingResult({ passage: "पढ़ना ज़रूरी", typed: "पढ\u093cना  ज\u093cरूरी\n", seconds: 60 }).mistakes).toBe(0);
    expect(typingResult({ passage: "\u095bरा", typed: "\u091c\u093cरा", seconds: 60 }).mistakes).toBe(0);
  });

  it("stays quick for a long test", () => {
    const long = Array.from({ length: 1500 }, (_, i) => `word${i % 97}`).join(" ");
    const start = performance.now();
    expect(typingResult({ passage: long, typed: long.replace("word50 ", ""), seconds: 900 }).mistakes).toBe(1);
    expect(performance.now() - start).toBeLessThan(1000);
  });
});

describe("Hindi Inscript keys", () => {
  // Read from the layout Windows ships (Devanagari - INSCRIPT, 00000439).
  const rows: [string, string, string][] = [
    ["KeyK", "क", "ख"], ["KeyI", "ग", "घ"], ["KeyU", "ह", "ङ"], ["Semicolon", "च", "छ"], ["KeyP", "ज", "झ"], ["BracketRight", "\u093c", "ञ"],
    ["Quote", "ट", "ठ"], ["BracketLeft", "ड", "ढ"], ["KeyC", "म", "ण"], ["KeyL", "त", "थ"], ["KeyO", "द", "ध"], ["KeyV", "न", "\u0929"],
    ["KeyH", "प", "फ"], ["KeyY", "ब", "भ"], ["Slash", "य", "\u095f"], ["KeyJ", "र", "\u0931"], ["KeyN", "ल", "ळ"], ["KeyB", "व", "\u0934"],
    ["KeyM", "स", "श"], ["Comma", ",", "ष"], ["Period", ".", "।"], ["KeyD", "्", "अ"], ["KeyE", "ा", "आ"], ["KeyF", "ि", "इ"], ["KeyR", "ी", "ई"],
    ["KeyG", "ु", "उ"], ["KeyT", "ू", "ऊ"], ["KeyS", "े", "ए"], ["KeyW", "ै", "ऐ"], ["KeyA", "ो", "ओ"], ["KeyQ", "ौ", "औ"], ["KeyX", "ं", "ँ"],
    ["KeyZ", "\u0946", "\u090e"], ["Backquote", "\u094a", "\u0912"], ["Backslash", "ॉ", "ऑ"], ["Equal", "ृ", "ऋ"], ["Minus", "-", "ः"],
    ["Digit1", "1", "ऍ"], ["Digit2", "2", "ॅ"], ["Digit3", "3", "्र"], ["Digit4", "4", "र्"], ["Digit5", "5", "ज्ञ"], ["Digit6", "6", "त्र"],
    ["Digit7", "7", "क्ष"], ["Digit8", "8", "श्र"], ["Digit9", "9", "("], ["Digit0", "0", ")"],
  ];
  it("gives the standard letter for every key, plain and with Shift", () => {
    for (const [code, plain, shifted] of rows) {
      expect(inscriptText(code, false), code).toBe(plain);
      expect(inscriptText(code, true), `Shift ${code}`).toBe(shifted);
    }
  });
  it("leaves every other key to the browser", () => {
    for (const code of ["Space", "Enter", "Backspace", "Tab", "ArrowLeft", "F5", "Numpad1", ""]) expect(inscriptText(code, false)).toBeUndefined();
  });
});

describe("practice passages", () => {
  it("has several in each language, with nothing the built-in keys can't type", () => {
    const typable = new Set([" ", ..."KeyKIUPCLOVHYJNBMDEFRGTSWAQXZ".replace("Key", "").split("").map((k) => `Key${k}`), "Semicolon", "BracketRight", "Quote", "BracketLeft", "Slash", "Comma", "Period", "Backquote", "Backslash", "Equal", "Minus", ..."0123456789".split("").map((d) => `Digit${d}`)]
      .flatMap((code) => code === " " ? [" "] : [...(inscriptText(code, false) ?? "").normalize("NFC"), ...(inscriptText(code, true) ?? "").normalize("NFC")]));
    for (const lang of ["en", "hi"] as const) {
      const list = passages.filter((item) => item.lang === lang);
      expect(list.length).toBeGreaterThanOrEqual(3);
      for (const { title, text } of list) {
        expect(text.split(" ").length, title).toBeGreaterThanOrEqual(150);
        expect(text, title).not.toMatch(/\s\s|\n|[“”‘’–—…]/);
        if (lang === "hi") for (const char of text.normalize("NFC")) expect(typable.has(char), `${title}: ${char} U+${char.codePointAt(0)!.toString(16)}`).toBe(true);
        else expect(text, title).toMatch(/^[\x20-\x7e]+$/);
      }
    }
  });
});
