type JsonResult = { ok: true; output: string } | { ok: false; error: string; line: number };

type JsonStep = "value" | "end" | "key" | "colon" | "objectTail" | "arrayTail" | "emptyObject" | "emptyArray";

// Some runtimes omit the position on JSON.parse errors. Walk the grammar only in that case.
function jsonErrorOffset(input: string): number {
  const steps: JsonStep[] = ["end", "value"];
  const spaces = /[\t\n\r ]*/y;
  const string = /"(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[\da-fA-F]{4}))*"/y;
  const atom = /(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/y;
  let offset = 0;

  while (steps.length) {
    spaces.lastIndex = offset;
    spaces.test(input);
    offset = spaces.lastIndex;
    const char = input[offset];
    const step = steps.pop();
    switch (step) {
      case "value":
        if (char === "{" || char === "[") {
          steps.push(char === "{" ? "emptyObject" : "emptyArray");
          offset++;
        } else {
          const token = char === '"' ? string : atom;
          token.lastIndex = offset;
          if (!token.test(input)) return offset;
          offset = token.lastIndex;
        }
        break;
      case "emptyObject":
      case "emptyArray":
        if (char === (step === "emptyObject" ? "}" : "]")) offset++;
        else if (step === "emptyObject") steps.push("objectTail", "value", "colon", "key");
        else steps.push("arrayTail", "value");
        break;
      case "key":
        string.lastIndex = offset;
        if (!string.test(input)) return offset;
        offset = string.lastIndex;
        break;
      case "colon":
        if (char !== ":") return offset;
        offset++;
        break;
      case "objectTail":
      case "arrayTail":
        if (char === (step === "objectTail" ? "}" : "]")) offset++;
        else if (char === ",") {
          if (step === "objectTail") steps.push("objectTail", "value", "colon", "key");
          else steps.push("arrayTail", "value");
          offset++;
        } else return offset;
        break;
      case "end":
        return offset;
    }
  }
  return offset;
}

export function formatJson(input: string, spaces: number | string = 2): JsonResult {
  try {
    return { ok: true, output: JSON.stringify(JSON.parse(input), null, spaces) };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const line = /\bline (\d+)/i.exec(message);
    const position = /\bposition (\d+)/i.exec(message);
    const offset = position ? Number(position[1]) : line ? 0 : jsonErrorOffset(input);
    return { ok: false, error: message, line: line ? Number(line[1]) : input.slice(0, offset).split(/\r\n|\n|\r/).length };
  }
}

export const minifyJson = (input: string) => formatJson(input, 0);

export function parseCsv(input: string, skipBlank = false, delimiter = ","): string[][] {
  input = input.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  let closedQuote = false;
  let hasField = false;

  function endField() {
    row.push(field);
    field = "";
    closedQuote = false;
    hasField = false;
  }

  function endRow() {
    const blank = !row.length && !hasField;
    endField();
    if (!skipBlank || !blank) rows.push(row);
    row = [];
  }

  for (let i = 0; i < input.length; i++) {
    const char = input[i];
    if (quoted) {
      if (char !== '"') field += char;
      else if (input[i + 1] === '"') {
        field += char;
        i++;
      } else {
        quoted = false;
        closedQuote = true;
      }
    } else if (char === delimiter) {
      endField();
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && input[i + 1] === "\n") i++;
      endRow();
    } else if (char === '"' && !hasField) {
      quoted = true;
      hasField = true;
    } else {
      if (closedQuote || char === '"') throw new Error("Unexpected text around a quoted CSV field.");
      field += char;
      hasField = true;
    }
  }
  if (quoted) throw new Error("A quoted CSV field is missing its closing quote.");
  if (hasField || row.length) endRow();
  return rows;
}

export function csvToJson(input: string, { delimiter = ",", header = true }: { delimiter?: string; header?: boolean } = {}): string {
  return rowsToJson(parseCsv(input, true, delimiter), header);
}

function rowsToJson(rows: string[][], header: boolean) {
  if (!header) return JSON.stringify(rows, null, 2);
  const [headers = [], ...records] = rows;
  if (new Set(headers).size !== headers.length) throw new Error("CSV column names must be unique.");
  return JSON.stringify(records.map((row) => {
    if (row.length > headers.length) throw new Error("A CSV row has more values than column names.");
    return Object.fromEntries(headers.map((key, index) => [key, row[index] ?? ""]));
  }), null, 2);
}

/** Turns a JSON list of objects (or of lists) into rows of cells. With objects, the first row holds the column names. */
export function jsonToTable(input: string): { rows: string[][]; named: boolean } {
  const data: unknown = JSON.parse(input);
  const cell = (value: unknown) => value == null ? "" : typeof value === "object" ? JSON.stringify(value) : String(value);
  if (Array.isArray(data) && data.length && data.every(Array.isArray)) {
    return { rows: (data as unknown[][]).map((row) => row.map(cell)), named: false };
  }
  if (!Array.isArray(data) || data.some((row) => !row || typeof row !== "object" || Array.isArray(row))) {
    throw new Error("Use a JSON list of objects.");
  }
  const records: Record<string, unknown>[] = data;
  const headers = new Set<string>();
  for (const row of records) for (const key of Object.keys(row)) headers.add(key);
  const columns = [...headers];
  return {
    rows: [columns, ...records.map((row) => columns.map((key) => cell(Object.hasOwn(row, key) ? row[key] : null)))],
    named: true,
  };
}

export function rowsToCsv(rows: string[][], delimiter = ",") {
  const escape = (field: string) =>
    field.includes(delimiter) || /["\r\n]/.test(field) ? '"' + field.replaceAll('"', '""') + '"' : field;
  return rows.map((row) => row.map(escape).join(delimiter)).join("\n");
}

export function jsonToCsv(input: string, { delimiter = ",", header = true }: { delimiter?: string; header?: boolean } = {}): string {
  const { rows, named } = jsonToTable(input);
  return rowsToCsv(named && !header ? rows.slice(1) : rows, delimiter);
}

export type Delimiter = "," | ";" | "\t";

/** Picks the separator used most often outside quotes in the first lines. Commas win ties. */
export function detectDelimiter(input: string): Delimiter {
  const counts: Record<Delimiter, number> = { ",": 0, ";": 0, "\t": 0 };
  let quoted = false;
  let lines = 0;
  for (let i = 0; i < input.length && i < 65_536 && lines < 20; i++) {
    const char = input[i];
    if (char === '"') quoted = !quoted;
    else if (quoted) continue;
    else if (char === "\n") lines++;
    else if (char === "," || char === ";" || char === "\t") counts[char]++;
  }
  return (Object.keys(counts) as Delimiter[]).reduce((best, key) => counts[key] > counts[best] ? key : best, ",");
}

export interface CsvConversion { json: string; preview: string[][]; rows: number; delimiter: Delimiter }

/** CSV to JSON with the rows needed for a preview (the column names and the first 50 rows). */
export function convertCsv(input: string, { delimiter = "auto", header = true }: { delimiter?: Delimiter | "auto"; header?: boolean } = {}): CsvConversion {
  const used = delimiter === "auto" ? detectDelimiter(input) : delimiter;
  const rows = parseCsv(input, true, used);
  return {
    json: rowsToJson(rows, header),
    preview: rows.slice(0, header ? 51 : 50),
    rows: Math.max(0, rows.length - (header ? 1 : 0)),
    delimiter: used,
  };
}

export interface JsonConversion { csv: string; preview: string[][]; rows: number; named: boolean }

export function convertJson(input: string, { delimiter = ",", header = true }: { delimiter?: string; header?: boolean } = {}): JsonConversion {
  const table = jsonToTable(input);
  const named = table.named && header;
  const rows = table.named && !header ? table.rows.slice(1) : table.rows;
  return { csv: rowsToCsv(rows, delimiter), preview: rows.slice(0, named ? 51 : 50), rows: rows.length - (named ? 1 : 0), named };
}

export type CaseMode = "upper" | "lower" | "title" | "sentence" | "camel" | "snake" | "kebab";

const wordPattern = /[\p{L}\p{N}][\p{L}\p{M}\p{N}]*(?:['’][\p{L}\p{N}][\p{L}\p{M}\p{N}]*)*/gu;
const lineBreak = /\r\n|\r|\n/;
const capitalize = (word: string) => word.replace(/^\p{L}/u, (letter) => letter.toUpperCase());

export function changeCase(input: string, mode: CaseMode) {
  if (mode === "upper") return input.toUpperCase();
  const lower = input.toLowerCase();
  if (mode === "lower") return lower;
  if (mode === "title") return lower.replace(wordPattern, capitalize);
  if (mode === "sentence") {
    return lower.replace(/(^|[.!?]+)([^\p{L}\p{N}]*)(\p{L})/gu, (_, end: string, gap: string, letter: string) =>
      end + gap + letter.toUpperCase());
  }
  // These become names in code and files, where an apostrophe is not allowed.
  const words = (lower.match(wordPattern) ?? []).map((word) => word.replace(/['’]/g, ""));
  if (mode === "camel") return words.map((word, index) => index ? capitalize(word) : word).join("");
  return words.join(mode === "snake" ? "_" : "-");
}

export function countText(input: string) {
  const trimmed = input.trim();
  const normalized = trimmed.replace(/\r\n?/g, "\n");
  return {
    words: (input.match(wordPattern) ?? []).length,
    characters: [...input].length,
    charactersNoSpaces: [...input.replace(/\s/gu, "")].length,
    lines: input ? input.split(lineBreak).length : 0,
    sentences: trimmed.split(/[.!?।॥]+/u).filter((segment) => /[\p{L}\p{N}]/u.test(segment)).length,
    paragraphs: normalized ? normalized.split(/\n[^\S\n]*\n\s*/u).length : 0,
  };
}

export function removeDuplicateLines(input: string, { ignoreCase = false, trim = false } = {}) {
  const seen = new Set<string>();
  return input.split(lineBreak).filter((line) => {
    let key = trim ? line.trim() : line;
    if (ignoreCase) key = key.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).join("\n");
}

export function sortLines(input: string, { reverse = false } = {}) {
  const collator = new Intl.Collator(undefined, { numeric: true });
  const direction = reverse ? -1 : 1;
  return input.split(lineBreak).sort((a, b) => direction * collator.compare(a, b)).join("\n");
}

export function base64Encode(input: string) {
  const bytes = new TextEncoder().encode(input);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 16_384) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 16_384));
  }
  return btoa(binary);
}

export function base64Decode(input: string) {
  return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true })
    .decode(Uint8Array.from(atob(input), (char) => char.charCodeAt(0)));
}

export const urlEncode = encodeURIComponent;
export const urlDecode = decodeURIComponent;

export interface LineChange {
  type: "same" | "removed" | "added";
  text: string;
}

export function diffLines(before: string, after: string): LineChange[] {
  const a = before ? before.split(lineBreak) : [];
  const b = after ? after.split(lineBreak) : [];
  const result: LineChange[] = [];

  // One LCS row, computed forwards or backwards so each half can be split without a full matrix.
  function scores(aStart: number, aEnd: number, bStart: number, bEnd: number, reverse: boolean) {
    const width = bEnd - bStart;
    const row = new Uint32Array(width + 1);
    for (let i = 0; i < aEnd - aStart; i++) {
      const line = a[reverse ? aEnd - 1 - i : aStart + i];
      let diagonal = 0;
      for (let j = 1; j <= width; j++) {
        const previous = row[j];
        row[j] = line === b[reverse ? bEnd - j : bStart + j]
          ? diagonal + 1 : Math.max(previous, row[j - 1]);
        diagonal = previous;
      }
    }
    return row;
  }

  function split(aStart: number, middle: number, aEnd: number, bStart: number, bEnd: number) {
    const left = scores(aStart, middle, bStart, bEnd, false);
    const right = scores(middle, aEnd, bStart, bEnd, true);
    let best = 0;
    let offset = 0;
    for (let i = 0; i < left.length; i++) {
      const score = left[i] + right[right.length - 1 - i];
      if (score > best) {
        best = score;
        offset = i;
      }
    }
    return bStart + offset;
  }

  function emit(type: LineChange["type"], lines: string[], start: number, end: number) {
    for (let i = start; i < end; i++) result.push({ type, text: lines[i] });
  }

  function diff(aStart: number, aEnd: number, bStart: number, bEnd: number) {
    while (aStart < aEnd && bStart < bEnd && a[aStart] === b[bStart]) {
      result.push({ type: "same", text: a[aStart] });
      aStart++;
      bStart++;
    }
    const suffixEnd = aEnd;
    while (aStart < aEnd && bStart < bEnd && a[aEnd - 1] === b[bEnd - 1]) {
      aEnd--;
      bEnd--;
    }
    if (aStart === aEnd || bStart === bEnd) {
      emit("removed", a, aStart, aEnd);
      emit("added", b, bStart, bEnd);
    } else if (aEnd - aStart === 1) {
      let match = bStart;
      while (match < bEnd && b[match] !== a[aStart]) match++;
      if (match === bEnd) {
        emit("removed", a, aStart, aEnd);
        emit("added", b, bStart, bEnd);
      } else {
        emit("added", b, bStart, match);
        emit("same", b, match, match + 1);
        emit("added", b, match + 1, bEnd);
      }
    } else {
      const middle = aStart + Math.floor((aEnd - aStart) / 2);
      const pivot = split(aStart, middle, aEnd, bStart, bEnd);
      diff(aStart, middle, bStart, pivot);
      diff(middle, aEnd, pivot, bEnd);
    }
    emit("same", a, aEnd, suffixEnd);
  }

  diff(0, a.length, 0, b.length);
  return result;
}

/** Words, counted with the browser's word rules when it has them (for scripts written without spaces). */
export function countWords(input: string): number {
  if (typeof Intl.Segmenter !== "function") return (input.match(wordPattern) ?? []).length;
  let words = 0;
  for (const part of new Intl.Segmenter(undefined, { granularity: "word" }).segment(input)) if (part.isWordLike) words++;
  return words;
}

/** Like countText, without copying the text into arrays, plus reading and speaking times in seconds. */
export function textStats(input: string) {
  let characters = 0;
  for (const _ of input) characters++;
  let charactersNoSpaces = 0;
  for (const _ of input.replace(/\s+/gu, "")) charactersNoSpaces++;
  let lines = input ? 1 : 0;
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    if (code === 10 || (code === 13 && input.charCodeAt(i + 1) !== 10)) lines++;
  }
  const trimmed = input.trim();
  const normalized = trimmed.replace(/\r\n?/g, "\n");
  const words = countWords(input);
  return {
    words, characters, charactersNoSpaces, lines,
    sentences: trimmed.split(/[.!?।॥]+/u).filter((segment) => /[\p{L}\p{N}]/u.test(segment)).length,
    paragraphs: normalized ? normalized.split(/\n[^\S\n]*\n\s*/u).length : 0,
    readingSeconds: Math.ceil(words / 200 * 60),
    speakingSeconds: Math.ceil(words / 130 * 60),
  };
}

export function formatDuration(seconds: number) {
  if (seconds < 60) return `${seconds} sec`;
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds % 3600 / 60);
  const rest = seconds % 60;
  if (hours) return `${hours} hr${minutes ? ` ${minutes} min` : ""}`;
  return `${minutes} min${rest ? ` ${rest} sec` : ""}`;
}

/** Splits into lines; a final line break is remembered instead of becoming an empty last line. */
function splitLines(input: string) {
  const lines = input.split(lineBreak);
  const trailing = lines.length > 1 && lines.at(-1) === "";
  if (trailing) lines.pop();
  return { lines, end: trailing ? "\n" : "" };
}

export function dedupeLines(input: string, { ignoreCase = false, trim = false, removeEmpty = false } = {}) {
  const { lines, end } = splitLines(input);
  const seen = new Set<string>();
  let duplicates = 0;
  let empty = 0;
  const kept: string[] = [];
  for (const original of lines) {
    const line = trim ? original.trim() : original;
    if (removeEmpty && !line.trim()) {
      empty++;
      continue;
    }
    const key = ignoreCase ? line.toLowerCase() : line;
    if (seen.has(key)) {
      duplicates++;
      continue;
    }
    seen.add(key);
    kept.push(line);
  }
  return { output: kept.join("\n") + (kept.length ? end : ""), duplicates, empty };
}

export type SortMode = "az" | "za" | "length" | "shuffle" | "reverse";

export function sortText(input: string, { mode = "az", numeric = true, ignoreCase = true }: { mode?: SortMode; numeric?: boolean; ignoreCase?: boolean } = {},
  random: () => number = Math.random) {
  const { lines, end } = splitLines(input);
  const collator = new Intl.Collator(undefined, { numeric, sensitivity: ignoreCase ? "base" : "variant", caseFirst: ignoreCase ? "false" : "upper" });
  if (mode === "az") lines.sort(collator.compare);
  else if (mode === "za") lines.sort((a, b) => collator.compare(b, a));
  else if (mode === "length") lines.sort((a, b) => [...a].length - [...b].length || collator.compare(a, b));
  else if (mode === "reverse") lines.reverse();
  else {
    for (let i = lines.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [lines[i], lines[j]] = [lines[j], lines[i]];
    }
  }
  return lines.join("\n") + end;
}

/** encodeURI keeps the parts of a whole link (like :/?&=) as they are; encodeURIComponent is for one value. */
export function convertUrlText(input: string, { decode = false, whole = false } = {}) {
  try {
    if (decode) return whole ? decodeURI(input) : decodeURIComponent(input);
    return whole ? encodeURI(input) : encodeURIComponent(input);
  } catch {
    throw new Error(decode
      ? "This text has a % sign that isn't followed by a valid code, like %20."
      : "This text has a broken character that can't be put in a link.");
  }
}

export function bytesToBase64(bytes: Uint8Array) {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 16_384) binary += String.fromCharCode(...bytes.subarray(i, i + 16_384));
  return btoa(binary);
}

/** Decodes Base64 to text. Accepts line breaks, spaces, the URL-safe letters (- and _), missing "=" and a data: link. */
export function decodeBase64Text(input: string) {
  let clean = input.trim().replace(/^data:[^,]*;base64,/i, "").replace(/\s+/g, "").replaceAll("-", "+").replaceAll("_", "/");
  if (clean.length % 4 === 1 || !/^[A-Za-z\d+/]*={0,2}$/.test(clean)) throw new Error("This isn't valid Base64. Base64 uses only A–Z, a–z, 0–9, + and /.");
  clean = clean.replace(/=+$/, "");
  clean += "=".repeat((4 - clean.length % 4) % 4);
  try {
    return base64Decode(clean);
  } catch {
    throw new Error("This Base64 doesn't hold readable text. It may be a file, like a picture.");
  }
}

/** Short, plain wording for the messages browsers give for broken JSON. */
export function plainJsonError(message: string) {
  message = message.replace(/,\s*".*" is not valid JSON$/s, "");
  const rules: [RegExp, string][] = [
    [/end of (JSON|data|input)|unexpected end/i, "The JSON ends too early. Something is missing at the end, like a } or ]."],
    [/unterminated string/i, "A piece of text is missing its closing quote."],
    [/bad control character|control character/i, "Text in quotes can't contain a line break or tab. Write \\n or \\t instead."],
    [/':' after/i, "Expected a colon (:) after the name."],
    [/property name/i, "Expected a name in double quotes here, like \"name\"."],
    [/',' or '}'/i, "Expected a comma (,) or } here."],
    [/',' or ']'/i, "Expected a comma (,) or ] here."],
    [/after JSON|after the JSON|non-whitespace/i, "There is extra text after the end of the JSON."],
    [/escape/i, "A backslash (\\) is followed by a letter that can't be used there."],
  ];
  for (const [pattern, text] of rules) if (pattern.test(message)) return text;
  const token = /unexpected token\s*'?([^'\s])/i.exec(message);
  if (token) return `Unexpected "${token[1]}" here.`;
  const short = message.replace(/^JSON\.parse:\s*/i, "").replace(/\s+(?:in JSON\s+)?at (?:position|line) .*$/s, "").trim();
  return short ? short[0].toUpperCase() + short.slice(1) : "This isn't valid JSON.";
}

/** Reads file bytes as text: UTF-8 (or UTF-16 with a byte order mark), else Windows-1252 with a note. */
export function decodeText(bytes: Uint8Array): { text: string; note?: string; binary?: boolean } {
  const sample = bytes.subarray(0, 8192);
  if (sample[0] === 0xff && sample[1] === 0xfe) return { text: new TextDecoder("utf-16le").decode(bytes) };
  if (sample[0] === 0xfe && sample[1] === 0xff) return { text: new TextDecoder("utf-16be").decode(bytes) };
  if (sample.includes(0)) return { text: "", binary: true };
  try {
    return { text: new TextDecoder("utf-8", { fatal: true }).decode(bytes) };
  } catch {
    return {
      text: new TextDecoder("windows-1252").decode(bytes),
      note: "This file isn't saved as UTF-8, so it was read as Western (Windows-1252). Some letters may look wrong.",
    };
  }
}

export interface DiffRow { left?: LineChange; right?: LineChange }

/** Puts changes side by side: removed lines on the left next to the lines added in their place. */
export function pairChanges(changes: LineChange[]): DiffRow[] {
  const rows: DiffRow[] = [];
  for (let i = 0; i < changes.length;) {
    if (changes[i].type === "same") {
      rows.push({ left: changes[i], right: changes[i] });
      i++;
      continue;
    }
    const removed: LineChange[] = [];
    const added: LineChange[] = [];
    while (i < changes.length && changes[i].type !== "same") (changes[i].type === "removed" ? removed : added).push(changes[i++]);
    for (let j = 0; j < Math.max(removed.length, added.length); j++) rows.push({ left: removed[j], right: added[j] });
  }
  return rows;
}

export function diffSummary(changes: LineChange[]) {
  let added = 0;
  let removed = 0;
  for (const change of changes) {
    if (change.type === "added") added++;
    else if (change.type === "removed") removed++;
  }
  return { added, removed, text: `${added} ${added === 1 ? "line" : "lines"} added, ${removed} removed` };
}

/** The comparison as plain text: "- " for removed lines, "+ " for added ones, two spaces for the rest. */
export function diffAsText(changes: LineChange[]) {
  return changes.map(({ type, text }) => (type === "removed" ? "- " : type === "added" ? "+ " : "  ") + text).join("\n");
}
