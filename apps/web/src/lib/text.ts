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

export function formatJson(input: string, spaces = 2): JsonResult {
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

export function parseCsv(input: string, skipBlank = false): string[][] {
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
    } else if (char === ",") {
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

export function csvToJson(input: string): string {
  const [headers = [], ...rows] = parseCsv(input, true);
  if (new Set(headers).size !== headers.length) throw new Error("CSV column names must be unique.");
  return JSON.stringify(rows.map((row) => {
    if (row.length > headers.length) throw new Error("A CSV row has more values than column names.");
    return Object.fromEntries(headers.map((key, index) => [key, row[index] ?? ""]));
  }), null, 2);
}

export function jsonToCsv(input: string): string {
  const rows: unknown = JSON.parse(input);
  if (!Array.isArray(rows) || rows.some((row) => !row || typeof row !== "object" || Array.isArray(row))) {
    throw new Error("Use a JSON list of objects.");
  }
  const records: Record<string, unknown>[] = rows;
  const headers = new Set<string>();
  for (const row of records) for (const key of Object.keys(row)) headers.add(key);
  const columns = [...headers];

  function escape(value: unknown) {
    const field = value == null ? "" : typeof value === "object" ? JSON.stringify(value) : String(value);
    return /[",\r\n]/.test(field) ? '"' + field.replaceAll('"', '""') + '"' : field;
  }

  return [
    columns.map(escape).join(","),
    ...records.map((row) => columns.map((key) => escape(Object.hasOwn(row, key) ? row[key] : null)).join(",")),
  ].join("\n");
}

type CaseMode = "upper" | "lower" | "title" | "sentence" | "camel" | "snake" | "kebab";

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
  const words = lower.match(wordPattern) ?? [];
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
