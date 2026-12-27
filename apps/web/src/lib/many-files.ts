export interface RenameRules {
  find: string;
  replace: string;
  prefix: string;
  suffix: string;
  letters: "keep" | "lower" | "upper";
  spaces: "keep" | "dash" | "underscore";
  number?: { base: string; start: number; digits: number };
}

const unsafe = /[<>:"/\\|?*\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069\uD800-\uDFFF]/gu;
const reserved = /^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[1-9¹²³]) *(?=\.|$)/i;
const trimEnd = (name: string) => name.replace(/[ .]+$/, "");
const encoder = new TextEncoder();

/** Leave room for the file ending and any number added to make the name unique. */
function fitName(part: string, tail = "") {
  const maxCharacters = 120 - [...tail].length;
  const maxBytes = 255 - encoder.encode(tail).length;
  let result = "";
  let characters = 0;
  let bytes = 0;
  for (const character of part) {
    const code = character.codePointAt(0)!;
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
    if (++characters > maxCharacters || bytes > maxBytes) break;
    result += character;
  }
  return trimEnd(result);
}

/** Applies the rules in file order, keeping file endings and resolving name clashes. */
export function newNames(names: readonly string[], rules: RenameRules): string[] {
  const taken = new Set<string>();
  const nextNumber = new Map<string, number>();
  return names.map((name, index) => {
    name = trimEnd(name);
    const dot = name.length > 7 && /\.tar\.gz$/i.test(name) ? name.length - 7 : name.lastIndexOf(".");
    const ending = dot > 0 ? fitName(name.slice(dot).replace(unsafe, "_"), "file-0000000000 (1000)") : "";
    let stem = dot > 0 ? name.slice(0, dot) : name;
    if (rules.find) stem = stem.replaceAll(rules.find, () => rules.replace);
    stem = rules.prefix + stem + rules.suffix;
    let serial = "";
    if (rules.number) {
      const { base, start, digits } = rules.number;
      serial = "-" + String(start + index).padStart(Math.min(digits, 10), "0");
      stem = base || stem;
    }
    if (rules.letters === "lower") stem = stem.toLowerCase();
    if (rules.letters === "upper") stem = stem.toUpperCase();
    if (rules.spaces !== "keep") stem = stem.replace(/\s+/g, rules.spaces === "dash" ? "-" : "_");
    stem = trimEnd(stem.normalize("NFC").replace(unsafe, "_")) || "file";

    function withSuffix(suffix: string) {
      const tail = serial + suffix + ending;
      let base = fitName(stem, tail) || "file";
      if (reserved.test(base + tail)) {
        base = fitName(base, "_" + tail).replace(reserved, (device) => device.trimEnd() + "_");
      }
      return base + tail;
    }

    let candidate = withSuffix("");
    const key = nameKey(candidate);
    let number = nextNumber.get(key) ?? 2;
    while (taken.has(nameKey(candidate))) {
      candidate = withSuffix(" (" + number++ + ")");
    }
    nextNumber.set(key, number);
    taken.add(nameKey(candidate));
    return candidate;
  });
}

const nameKey = (name: string) => name.normalize("NFC").toLowerCase();

/** Reads a file's hash only when a non-empty file of the same size exists. */
export async function sameFiles<T extends { size: number; time: number }>(
  files: readonly T[],
  hash: (file: T, progress: { checkedBytes: number; totalBytes: number }) => Promise<string>,
): Promise<T[][]> {
  const sizes = new Map<number, T[]>();
  for (const file of files) {
    const bucket = sizes.get(file.size);
    if (bucket) bucket.push(file);
    else sizes.set(file.size, [file]);
  }

  const totalBytes = [...sizes].reduce((sum, [size, bucket]) => sum + (bucket.length > 1 ? size * bucket.length : 0), 0);
  let checkedBytes = 0;
  const duplicates: T[][] = [];
  for (const [size, bucket] of sizes) {
    if (bucket.length < 2) continue;
    if (!size) {
      duplicates.push(bucket.sort((a, b) => a.time - b.time));
      continue;
    }
    const hashes = new Map<string, T[]>();
    for (const file of bucket) {
      const digest = await hash(file, { checkedBytes, totalBytes });
      checkedBytes += size;
      const matches = hashes.get(digest);
      if (matches) matches.push(file);
      else hashes.set(digest, [file]);
    }
    for (const matches of hashes.values()) {
      if (matches.length > 1) duplicates.push(matches.sort((a, b) => a.time - b.time));
    }
  }
  const extraBytes = (group: T[]) => group[0].size * (group.length - 1);
  return duplicates.sort((a, b) => extraBytes(b) - extraBytes(a));
}
