import { describe, it, expect } from "vitest";
import {
  formatJson, minifyJson, parseCsv, csvToJson, jsonToCsv, changeCase, countText,
  removeDuplicateLines, sortLines, base64Encode, base64Decode, urlEncode, urlDecode, diffLines,
} from "../../apps/web/src/lib/text";

describe("JSON", () => {
  it("formats and minifies", () => {
    expect(formatJson('{"a":1,"b":[1,2]}', 2)).toEqual({ ok: true, output: '{\n  "a": 1,\n  "b": [\n    1,\n    2\n  ]\n}' });
    expect(minifyJson('{ "a" : 1 }')).toEqual({ ok: true, output: '{"a":1}' });
  });
  it("reports invalid JSON with a line number", () => {
    const r = formatJson('{\n  "a": 1,\n  "b": \n}', 2);
    expect(r.ok).toBe(false);
    if (!r.ok) { expect(r.error.length).toBeGreaterThan(0); expect(r.line).toBe(4); }
  });
});

describe("CSV", () => {
  it("parses quoted fields, commas, escaped quotes and newlines in quotes", () => {
    expect(parseCsv('a,b\n"x, y","he said ""hi"""\n"multi\nline",3')).toEqual([
      ["a", "b"], ["x, y", 'he said "hi"'], ["multi\nline", "3"],
    ]);
  });
  it("handles CRLF and a trailing newline", () => {
    expect(parseCsv("a,b\r\n1,2\r\n")).toEqual([["a", "b"], ["1", "2"]]);
  });
  it("csv <-> json round trip", () => {
    const json = csvToJson("name,age\nAsha,31\nRavi,27");
    expect(JSON.parse(json)).toEqual([{ name: "Asha", age: "31" }, { name: "Ravi", age: "27" }]);
    expect(jsonToCsv('[{"name":"A, B","n":1},{"name":"C","n":2,"extra":true}]'))
      .toBe('name,n,extra\n"A, B",1,\nC,2,true');
  });
});

describe("text helpers", () => {
  it("changes case", () => {
    expect(changeCase("hello world foo", "upper")).toBe("HELLO WORLD FOO");
    expect(changeCase("HELLO World", "lower")).toBe("hello world");
    expect(changeCase("hello wORLD", "title")).toBe("Hello World");
    expect(changeCase("hello. how ARE you? fine", "sentence")).toBe("Hello. How are you? Fine");
    expect(changeCase("Hello big World", "camel")).toBe("helloBigWorld");
    expect(changeCase("Hello big World", "snake")).toBe("hello_big_world");
    expect(changeCase("Hello big World", "kebab")).toBe("hello-big-world");
  });
  it("counts words, characters, lines, sentences, paragraphs", () => {
    const c = countText("Hello world. This is Alloo!\n\nNew para here.");
    expect(c).toEqual({ words: 8, characters: 43, charactersNoSpaces: 35, lines: 3, sentences: 3, paragraphs: 2 });
    expect(countText("")).toEqual({ words: 0, characters: 0, charactersNoSpaces: 0, lines: 0, sentences: 0, paragraphs: 0 });
    expect(countText("नमस्ते दुनिया").words).toBe(2);
  });
  it("removes duplicate lines (keeps first, optional case/trim)", () => {
    expect(removeDuplicateLines("a\nb\na\nB\n b", {})).toBe("a\nb\nB\n b");
    expect(removeDuplicateLines("a\nb\na\nB\n b", { ignoreCase: true, trim: true })).toBe("a\nb");
  });
  it("sorts lines (natural, numeric aware, reverse)", () => {
    expect(sortLines("b\na\nc", {})).toBe("a\nb\nc");
    expect(sortLines("item10\nitem2\nitem1", {})).toBe("item1\nitem2\nitem10");
    expect(sortLines("b\na\nc", { reverse: true })).toBe("c\nb\na");
  });
  it("base64 is unicode safe", () => {
    expect(base64Encode("hello")).toBe("aGVsbG8=");
    expect(base64Decode(base64Encode("नमस्ते 👋"))).toBe("नमस्ते 👋");
    expect(() => base64Decode("%%%")).toThrow();
  });
  it("url encode/decode", () => {
    expect(urlEncode("a b&c=d/é")).toBe("a%20b%26c%3Dd%2F%C3%A9");
    expect(urlDecode("a%20b%26c")).toBe("a b&c");
  });
  it("diffs lines", () => {
    expect(diffLines("a\nb\nc", "a\nx\nc")).toEqual([
      { type: "same", text: "a" }, { type: "removed", text: "b" }, { type: "added", text: "x" }, { type: "same", text: "c" },
    ]);
    expect(diffLines("", "a")).toEqual([{ type: "added", text: "a" }]);
  });
});
