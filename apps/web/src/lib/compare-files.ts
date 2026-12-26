/** What comparing two files found. Offsets count from 0, like the hex excerpt. */
export interface Comparison {
  firstSize: number;
  secondSize: number;
  /** The first byte that differs, or -1 when the files are identical. When one file is the
   * start of the other, this is where the shorter one ends. */
  firstDiff: number;
  /** Every byte that differs, counting the extra bytes of the longer file. null when counting
   * stopped at the first difference. */
  diffCount: number | null;
}

/** Bytes of both files around the first difference. */
export interface Excerpt {
  start: number;
  first: Uint8Array;
  second: Uint8Array;
}

export interface HexCell {
  /** Two hex digits, or "--" when this file has no byte here. */
  text: string;
  differs: boolean;
}

/** How many bytes the excerpt shows, and how many of them come before the first difference. */
export const excerptLength = 16;
const excerptBefore = 8;

const count = (n: number) => n.toLocaleString("en-US");

/** "1 byte", "2,048 bytes". */
export function bytesText(n: number) {
  return `${count(n)} ${n === 1 ? "byte" : "bytes"}`;
}

/** "0x0", "0x1F". */
export function hexOffset(n: number) {
  return "0x" + n.toString(16).toUpperCase();
}

/** Where to start the excerpt so the first difference has some bytes before it. */
export function excerptStart(firstDiff: number) {
  return Math.max(0, firstDiff - excerptBefore);
}

/** The headline, in plain words. */
export function verdict(result: Comparison) {
  const { firstSize, secondSize, firstDiff, diffCount } = result;
  if (firstDiff < 0) return "The files are identical.";
  const shorter = Math.min(firstSize, secondSize);
  const ends = firstSize !== secondSize && firstDiff === shorter
    ? `, where the ${firstSize < secondSize ? "first" : "second"} file ends`
    : "";
  const counted = diffCount === null ? "" : ` ${bytesText(diffCount)} ${diffCount === 1 ? "differs" : "differ"}.`;
  return `The files differ: first difference at byte ${count(firstDiff)} (${hexOffset(firstDiff)})${ends}.${counted}`;
}

/** The sizes, and which file is bigger. */
export function sizeNote({ firstSize, secondSize }: Pick<Comparison, "firstSize" | "secondSize">) {
  if (firstSize === secondSize) return `Both files are ${bytesText(firstSize)}.`;
  const bigger = firstSize > secondSize ? "first" : "second";
  return `First file: ${bytesText(firstSize)}. Second file: ${bytesText(secondSize)}. `
    + `The ${bigger} file is bigger by ${bytesText(Math.abs(firstSize - secondSize))}.`;
}

/** One row of the excerpt for each file, with the bytes that differ marked. */
export function excerptCells({ first, second }: Excerpt): [HexCell[], HexCell[]] {
  const length = Math.max(first.length, second.length);
  const rows: [HexCell[], HexCell[]] = [[], []];
  for (let i = 0; i < length; i++) {
    const differs = i >= first.length || i >= second.length || first[i] !== second[i];
    rows.forEach((row, side) => {
      const bytes = side ? second : first;
      row.push({ text: i < bytes.length ? bytes[i].toString(16).padStart(2, "0") : "--", differs });
    });
  }
  return rows;
}
