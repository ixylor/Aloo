import { describe, it, expect } from "vitest";
import {
  countText, countWords, textStats, formatDuration, dedupeLines, sortText, convertUrlText, bytesToBase64,
  decodeBase64Text, plainJsonError, decodeText, pairChanges, diffSummary, diffAsText, diffLines,
  parseCsv, csvToJson, jsonToCsv, detectDelimiter, convertCsv, convertJson, formatJson, rowsToCsv,
} from "../../apps/web/src/lib/text";

describe("word counter stats", () => {
  it("matches countText and adds reading and speaking times", () => {
    for (const sample of ["", "Hello world. This is Alloo!\n\nNew para here.", "a\r\nb\rc\n", "  tabs\tand  spaces  "]) {
      const { words, characters, charactersNoSpaces, lines, sentences, paragraphs } = textStats(sample);
      expect({ words, characters, charactersNoSpaces, lines, sentences, paragraphs }).toEqual(countText(sample));
    }
    const stats = textStats("word ".repeat(400));
    expect(stats.readingSeconds).toBe(120);
    expect(stats.speakingSeconds).toBe(Math.ceil(400 / 130 * 60));
  });
  it("counts words in Hindi and in scripts without spaces", () => {
    expect(countWords("Hello world. This is Alloo!")).toBe(5);
    expect(countWords("नमस्ते दुनिया")).toBe(2);
    expect(countWords("मेरा नाम आशा है।")).toBe(4);
    expect(countWords("我喜欢读书")).toBeGreaterThan(1);
    expect(textStats("नमस्ते 👋").characters).toBe(8);
  });
  it("formats durations", () => {
    expect(formatDuration(0)).toBe("0 sec");
    expect(formatDuration(45)).toBe("45 sec");
    expect(formatDuration(60)).toBe("1 min");
    expect(formatDuration(135)).toBe("2 min 15 sec");
    expect(formatDuration(3720)).toBe("1 hr 2 min");
  });
});

describe("remove duplicate lines", () => {
  it("counts what was removed and keeps a final line break", () => {
    expect(dedupeLines("a\nb\na\nc")).toEqual({ output: "a\nb\nc", duplicates: 1, empty: 0 });
    expect(dedupeLines("a\nA\n a \n\nb\n\n", { ignoreCase: true, trim: true, removeEmpty: true }))
      .toEqual({ output: "a\nb\n", duplicates: 2, empty: 2 });
    expect(dedupeLines("x\r\nx\r\n")).toEqual({ output: "x\n", duplicates: 1, empty: 0 });
  });
});

describe("sort text", () => {
  it("sorts in every mode", () => {
    expect(sortText("item10\nitem2\nitem1")).toBe("item1\nitem2\nitem10");
    expect(sortText("item10\nitem2\nitem1", { numeric: false })).toBe("item1\nitem10\nitem2");
    expect(sortText("b\nC\na", { mode: "za" })).toBe("C\nb\na");
    expect(sortText("ccc\na\nbb", { mode: "length" })).toBe("a\nbb\nccc");
    expect(sortText("1\n2\n3\n", { mode: "reverse" })).toBe("3\n2\n1\n");
    expect(sortText("b\na\n")).toBe("a\nb\n");
    expect(sortText("a\nB\nA\nb", { ignoreCase: false })).toBe("A\na\nB\nb");
    const shuffled = sortText("1\n2\n3\n4", { mode: "shuffle" }, () => 0);
    expect(shuffled.split("\n").sort()).toEqual(["1", "2", "3", "4"]);
    expect(shuffled).toBe("2\n3\n4\n1");
  });
});

describe("url and base64", () => {
  it("encodes a value or a whole link", () => {
    expect(convertUrlText("a b&c")).toBe("a%20b%26c");
    expect(convertUrlText("https://x.in/a b?q=1&r=é", { whole: true })).toBe("https://x.in/a%20b?q=1&r=%C3%A9");
    expect(convertUrlText("a%20b%26c", { decode: true })).toBe("a b&c");
    expect(convertUrlText("a%20b%26c", { decode: true, whole: true })).toBe("a b%26c");
    expect(() => convertUrlText("100%", { decode: true })).toThrow(/% sign/);
    expect(() => convertUrlText("\ud800")).toThrow(/broken character/);
  });
  it("decodes forgiving Base64 and reports problems plainly", () => {
    expect(bytesToBase64(new Uint8Array([0, 255, 1]))).toBe("AP8B");
    expect(decodeBase64Text("4KSo4KSu4KS4\n4KWN4KSk4KWH")).toBe("नमस्ते");
    expect(decodeBase64Text("aGVsbG8")).toBe("hello");
    expect(decodeBase64Text("data:text/plain;base64,aGk=")).toBe("hi");
    expect(decodeBase64Text("PDw_Pz4-")).toBe("<<??>>");
    expect(() => decodeBase64Text("%%%")).toThrow(/valid Base64/);
    expect(() => decodeBase64Text("/w==")).toThrow(/readable text/);
  });
});

describe("JSON errors", () => {
  it("uses plain words", () => {
    expect(plainJsonError("Unexpected token '}', \"{\n  \"b\": \n}\" is not valid JSON")).toBe('Unexpected "}" here.');
    expect(plainJsonError("Unexpected end of JSON input")).toMatch(/ends too early/);
    expect(plainJsonError("Expected ':' after property name in JSON at position 5 (line 1 column 6)")).toMatch(/colon/);
    expect(plainJsonError("Expected double-quoted property name in JSON at position 9")).toMatch(/double quotes/);
    expect(plainJsonError("JSON.parse: unexpected character at line 4 column 1 of the JSON data")).toBe("Unexpected character");
  });
  it("formats with tabs", () => {
    expect(formatJson('{"a":1}', "\t")).toEqual({ ok: true, output: '{\n\t"a": 1\n}' });
  });
});

describe("CSV options", () => {
  it("detects the separator", () => {
    expect(detectDelimiter("a;b;c\n1;2;3")).toBe(";");
    expect(detectDelimiter("a\tb\n1\t2")).toBe("\t");
    expect(detectDelimiter('"x;y;z",b\n1,2')).toBe(",");
    expect(detectDelimiter("one column")).toBe(",");
  });
  it("converts with any separator, with or without column names", () => {
    expect(parseCsv("a;b\n1;\"2;3\"", false, ";")).toEqual([["a", "b"], ["1", "2;3"]]);
    expect(JSON.parse(csvToJson("a\tb\n1\t2", { delimiter: "\t" }))).toEqual([{ a: "1", b: "2" }]);
    const result = convertCsv("a;b\n1;2\n3;4");
    expect(result.delimiter).toBe(";");
    expect(result.rows).toBe(2);
    expect(result.preview).toEqual([["a", "b"], ["1", "2"], ["3", "4"]]);
    expect(JSON.parse(convertCsv("1,2\n3,4", { header: false }).json)).toEqual([["1", "2"], ["3", "4"]]);
    expect(convertCsv(Array.from({ length: 100 }, (_, i) => String(i)).join("\n")).preview).toHaveLength(51);
  });
  it("turns JSON into CSV with options", () => {
    expect(jsonToCsv('[{"a":1,"b":"x; y"}]', { delimiter: ";" })).toBe('a;b\n1;"x; y"');
    expect(jsonToCsv('[{"a":1,"b":2}]', { header: false })).toBe("1,2");
    expect(jsonToCsv('[[1,"x,y"],[2,null]]')).toBe('1,"x,y"\n2,');
    expect(rowsToCsv([["a\tb", "c"]], "\t")).toBe('"a\tb"\tc');
    const result = convertJson('[{"a":1},{"a":2,"b":true}]');
    expect(result).toEqual({ csv: "a,b\n1,\n2,true", preview: [["a", "b"], ["1", ""], ["2", "true"]], rows: 2, named: true });
    expect(() => jsonToCsv('{"a":1}')).toThrow(/list of objects/);
  });
});

describe("reading files as text", () => {
  it("reads UTF-8, UTF-16 and falls back to Windows-1252", () => {
    expect(decodeText(new TextEncoder().encode("नमस्ते"))).toEqual({ text: "नमस्ते" });
    expect(decodeText(new Uint8Array([0xef, 0xbb, 0xbf, 0x68, 0x69]))).toEqual({ text: "hi" });
    expect(decodeText(new Uint8Array([0xff, 0xfe, 0x68, 0, 0x69, 0]))).toEqual({ text: "hi" });
    const latin = decodeText(new Uint8Array([0x63, 0x61, 0x66, 0xe9]));
    expect(latin.text).toBe("café");
    expect(latin.note).toMatch(/UTF-8/);
    expect(decodeText(new Uint8Array([0x89, 0x50, 0, 0])).binary).toBe(true);
  });
});

describe("text compare", () => {
  it("pairs changes side by side, sums them up and writes them as text", () => {
    const changes = diffLines("a\nb\nc\nd", "a\nx\ny\nd");
    expect(pairChanges(changes)).toEqual([
      { left: { type: "same", text: "a" }, right: { type: "same", text: "a" } },
      { left: { type: "removed", text: "b" }, right: { type: "added", text: "x" } },
      { left: { type: "removed", text: "c" }, right: { type: "added", text: "y" } },
      { left: { type: "same", text: "d" }, right: { type: "same", text: "d" } },
    ]);
    expect(diffSummary(changes).text).toBe("2 lines added, 2 removed");
    expect(diffSummary(diffLines("a", "a\nb")).text).toBe("1 line added, 0 removed");
    expect(diffAsText(diffLines("a\nb", "a\nc"))).toBe("  a\n- b\n+ c");
  });
});
