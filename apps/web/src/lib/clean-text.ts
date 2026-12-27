/** Clean up text pasted from PDFs, WhatsApp or websites, counting each kind of change. */

export interface CleanOptions {
  /** Join lines broken in the middle of a sentence into paragraphs (blank lines stay as breaks). */
  joinLines: boolean;
  /** Join words split with a hyphen at the end of a line ("infor-" + "mation"). */
  fixHyphens: boolean;
  /** Turn runs of spaces and tabs into one space. */
  collapseSpaces: boolean;
  /** Remove zero-width spaces, byte order marks, soft hyphens, direction marks and control characters. */
  removeInvisible: boolean;
  /** Turn non-breaking and other special spaces into normal spaces. */
  normalSpaces: boolean;
  /** Turn curly quotes into straight ones. */
  straightQuotes: boolean;
  /** Remove spaces at the start and end of each line. */
  trimLines: boolean;
  /** Remove empty lines. */
  removeEmptyLines: boolean;
}

export const defaultCleanOptions: CleanOptions = {
  joinLines: true, fixHyphens: true, collapseSpaces: true, removeInvisible: true,
  normalSpaces: true, straightQuotes: false, trimLines: true, removeEmptyLines: false,
};

export interface CleanCounts {
  invisible: number;
  spaces: number;
  quotes: number;
  trimmed: number;
  extraSpaces: number;
  hyphens: number;
  joined: number;
  emptyLines: number;
}

/**
 * Invisible characters. Zero-width joiners (U+200C, U+200D) are kept: Hindi and other scripts
 * and emoji need them.
 */
const invisible = /[\u200B\u2060\uFEFF\u00AD\u180E\u200E\u200F\u061C\u202A-\u202E\u2066-\u2069\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
const specialSpaces = /[\u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]/g;
const singleQuotes = /[‘’‚‛]/g;
const doubleQuotes = /[“”„‟]/g;
/** Lines that start something new: list items, numbered points and chat messages with a date. */
const newItem = /^(?:[•●▪◦■□➢➤►\-*–]\s|\(?(?:\d{1,3}|[a-zA-Z])[.)]\s|\[?\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4})/;

function count(text: string, pattern: RegExp, replacement: string, add: (n: number) => void) {
  let n = 0;
  const result = text.replace(pattern, () => {
    n++;
    return replacement;
  });
  add(n);
  return result;
}

export function cleanText(input: string, options: CleanOptions): { text: string; counts: CleanCounts } {
  const counts: CleanCounts = { invisible: 0, spaces: 0, quotes: 0, trimmed: 0, extraSpaces: 0, hyphens: 0, joined: 0, emptyLines: 0 };
  let text = input.replace(/\r\n?|[\u2028\u2029]/g, "\n");
  if (options.removeInvisible) text = count(text, invisible, "", (n) => { counts.invisible = n; });
  if (options.normalSpaces) text = count(text, specialSpaces, " ", (n) => { counts.spaces = n; });
  if (options.straightQuotes) {
    text = count(text, singleQuotes, "'", (n) => { counts.quotes += n; });
    text = count(text, doubleQuotes, "\"", (n) => { counts.quotes += n; });
  }

  let lines = text.split("\n");
  if (options.trimLines) {
    lines = lines.map((line) => {
      const trimmed = line.replace(/^[ \t]+|[ \t]+$/g, "");
      if (trimmed !== line) counts.trimmed++;
      return trimmed;
    });
  }
  if (options.collapseSpaces) {
    lines = lines.map((line) => line.replace(/[ \t]{2,}|\t/g, (run) => {
      counts.extraSpaces += run.length - 1;
      return " ";
    }));
  }

  if (options.fixHyphens) {
    const mended: string[] = [];
    for (const line of lines) {
      const before = mended.at(-1);
      const end = before?.match(/(\p{L})-[ \t]*$/u);
      const start = line.match(/^[ \t]*(?=\p{Ll})/u);
      if (before !== undefined && end && start) {
        mended[mended.length - 1] = before.slice(0, before.length - end[0].length + 1) + line.slice(start[0].length);
        counts.hyphens++;
      } else mended.push(line);
    }
    lines = mended;
  }

  if (options.joinLines) {
    const joined: string[] = [];
    let blank = false;
    for (const line of lines) {
      const empty = !line.trim();
      const before = joined.at(-1);
      if (empty) {
        if (blank || !joined.length) counts.emptyLines++;
        else joined.push("");
        blank = true;
        continue;
      }
      if (before !== undefined && !blank && before.trim() && !newItem.test(line.trimStart())) {
        joined[joined.length - 1] = before.replace(/[ \t]+$/, "") + " " + line.replace(/^[ \t]+/, "");
        counts.joined++;
      } else joined.push(line);
      blank = false;
    }
    if (joined.at(-1) === "" && joined.length) {
      joined.pop();
      counts.emptyLines++;
    }
    lines = joined;
  }

  if (options.removeEmptyLines) {
    lines = lines.filter((line) => {
      if (line.trim()) return true;
      counts.emptyLines++;
      return false;
    });
  }
  return { text: lines.join("\n"), counts };
}

/** The changes made, in plain words, for the counts that are above zero. */
export function describeCounts(counts: CleanCounts) {
  const plural = (n: number, one: string, many: string) => `${n.toLocaleString("en-IN")} ${n === 1 ? one : many}`;
  const said: string[] = [];
  if (counts.joined) said.push(`Joined ${plural(counts.joined, "broken line", "broken lines")}`);
  if (counts.hyphens) said.push(`Mended ${plural(counts.hyphens, "word split by a hyphen", "words split by a hyphen")}`);
  if (counts.invisible) said.push(`Removed ${plural(counts.invisible, "hidden character", "hidden characters")}`);
  if (counts.spaces) said.push(`Changed ${plural(counts.spaces, "special space", "special spaces")} to normal spaces`);
  if (counts.extraSpaces) said.push(`Removed ${plural(counts.extraSpaces, "extra space", "extra spaces")}`);
  if (counts.trimmed) said.push(`Trimmed spaces from ${plural(counts.trimmed, "line", "lines")}`);
  if (counts.quotes) said.push(`Straightened ${plural(counts.quotes, "curly quote", "curly quotes")}`);
  if (counts.emptyLines) said.push(`Removed ${plural(counts.emptyLines, "empty line", "empty lines")}`);
  return said;
}
