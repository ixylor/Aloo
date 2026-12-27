import { describe, it, expect } from "vitest";
import { cleanText, defaultCleanOptions, describeCounts, type CleanOptions } from "../../apps/web/src/lib/clean-text";

const none: CleanOptions = {
  joinLines: false, fixHyphens: false, collapseSpaces: false, removeInvisible: false,
  normalSpaces: false, straightQuotes: false, trimLines: false, removeEmptyLines: false,
};
const only = (more: Partial<CleanOptions>) => ({ ...none, ...more });

describe("clean up text", () => {
  it("joins lines broken in the middle of sentences into paragraphs, keeping blank lines as breaks", () => {
    const pdf = "The quick brown fox\njumps over the lazy\ndog.\n\nA second paragraph\nstarts here.";
    const { text, counts } = cleanText(pdf, defaultCleanOptions);
    expect(text).toBe("The quick brown fox jumps over the lazy dog.\n\nA second paragraph starts here.");
    expect(counts.joined).toBe(3);
  });

  it("keeps list items, numbered points and chat messages on their own lines", () => {
    const list = "Bring:\n- photo\n- Aadhaar card\n1. Fill the form\n2) Sign it\n(a) first\n[12/03/24, 10:15 am] Asha: hello\nthere\n12/03/2024, 10:16 - Ravi: ok";
    expect(cleanText(list, defaultCleanOptions).text).toBe(
      "Bring:\n- photo\n- Aadhaar card\n1. Fill the form\n2) Sign it\n(a) first\n[12/03/24, 10:15 am] Asha: hello there\n12/03/2024, 10:16 - Ravi: ok");
  });

  it("mends words split with a hyphen at the end of a line, but not real hyphens", () => {
    const { text, counts } = cleanText("infor-\nmation and well-\nKnown\nself-made", only({ fixHyphens: true }));
    expect(text).toBe("information and well-\nKnown\nself-made");
    expect(counts.hyphens).toBe(1);
    expect(cleanText("an infor-  \n  mation", defaultCleanOptions).text).toBe("an information");
  });

  it("collapses runs of spaces and tabs", () => {
    const { text, counts } = cleanText("a   b\t\tc d", only({ collapseSpaces: true }));
    expect(text).toBe("a b c d");
    expect(counts.extraSpaces).toBe(3);
  });

  it("removes invisible characters but keeps the joiners Hindi and emoji need", () => {
    const input = "\uFEFFhel\u200Blo\u00AD wor\u2060ld\u200E क्\u200Dष 👍🏽\u200D";
    const { text, counts } = cleanText(input, only({ removeInvisible: true }));
    expect(text).toBe("hello world क्\u200Dष 👍🏽\u200D");
    expect(counts.invisible).toBe(5);
  });

  it("changes non-breaking and other special spaces to normal spaces", () => {
    const { text, counts } = cleanText("Rs.\u00A0500\u202Fonly\u2009now", only({ normalSpaces: true }));
    expect(text).toBe("Rs. 500 only now");
    expect(counts.spaces).toBe(3);
  });

  it("straightens curly quotes only when asked", () => {
    const input = "“Hello,” she said. ‘It’s fine.’";
    expect(cleanText(input, defaultCleanOptions).text).toBe(input);
    const { text, counts } = cleanText(input, { ...defaultCleanOptions, straightQuotes: true });
    expect(text).toBe("\"Hello,\" she said. 'It's fine.'");
    expect(counts.quotes).toBe(5);
  });

  it("trims each line", () => {
    const { text, counts } = cleanText("  one \n two\nthree", only({ trimLines: true }));
    expect(text).toBe("one\ntwo\nthree");
    expect(counts.trimmed).toBe(2);
  });

  it("removes empty lines when asked; joining also drops extra blank lines", () => {
    expect(cleanText("a\n\n \nb\n", only({ removeEmptyLines: true }))).toEqual({
      text: "a\nb", counts: expect.objectContaining({ emptyLines: 3 }),
    });
    const joined = cleanText("\n\npara one\n\n\n\npara two\n\n", defaultCleanOptions);
    expect(joined.text).toBe("para one\n\npara two");
    expect(joined.counts.emptyLines).toBe(6);
    expect(cleanText("one\ntwo\n\nthree", { ...defaultCleanOptions, removeEmptyLines: true }).text).toBe("one two\nthree");
  });

  it("handles Windows line endings and Hindi text", () => {
    expect(cleanText("भारत एक\r\nविशाल देश\r\nहै।", defaultCleanOptions).text).toBe("भारत एक विशाल देश है।");
  });

  it("changes nothing with every option off", () => {
    const input = " a  \n\n“b”\u00A0\u200B";
    const { text, counts } = cleanText(input, none);
    expect(text).toBe(input);
    expect(describeCounts(counts)).toEqual([]);
  });

  it("describes the changes in plain words", () => {
    const { counts } = cleanText("a  b\nc\u200B", defaultCleanOptions);
    expect(describeCounts(counts)).toEqual(["Joined 1 broken line", "Removed 1 hidden character", "Removed 1 extra space"]);
  });
});
