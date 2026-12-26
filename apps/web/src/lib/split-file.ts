import { formatBytes } from "./format";

/** Most parts one file is split into, so the page stays quick. */
export const maxParts = 999;

export interface Part {
  name: string;
  start: number;
  end: number;
}

export type Plan = { parts: Part[] } | { problem: string };

/** "movie.bin.001": three digits, more when there are over 999 parts. */
export function partName(name: string, index: number, total: number) {
  return `${name}.${String(index + 1).padStart(Math.max(3, String(total).length), "0")}`;
}

function cut(name: string, size: number, partSize: number): Part[] {
  const parts: Part[] = [];
  const total = Math.ceil(size / partSize);
  for (let index = 0; index < total; index++) {
    parts.push({ name: partName(name, index, total), start: index * partSize, end: Math.min(size, (index + 1) * partSize) });
  }
  return parts;
}

/** Pieces of `partSize` bytes; the last one holds what is left. */
export function splitBySize(name: string, size: number, partSize: number | null): Plan {
  if (partSize === null || partSize < 1) return { problem: "Type a part size like 100 KB, 5 MB or 1.5 GB." };
  if (!size) return { problem: "This file is empty, so there is nothing to split." };
  if (partSize >= size) return { problem: `The whole file (${formatBytes(size)}) already fits in one part of that size. Choose a smaller part size.` };
  const total = Math.ceil(size / partSize);
  if (total > maxParts) return { problem: `That would make ${total.toLocaleString("en-US")} parts. Choose a bigger part size, so there are at most ${maxParts}.` };
  return { parts: cut(name, size, partSize) };
}

/** `count` pieces of nearly the same size; the first ones are a byte bigger when it does not divide evenly. */
export function splitByCount(name: string, size: number, count: number): Plan {
  if (!Number.isInteger(count) || count < 2) return { problem: "Type a whole number of parts, 2 or more." };
  if (count > maxParts) return { problem: `Choose at most ${maxParts} parts.` };
  if (!size) return { problem: "This file is empty, so there is nothing to split." };
  if (count > size) return { problem: `This file has only ${size} ${size === 1 ? "byte" : "bytes"}, so it can't be split into ${count} parts.` };
  const small = Math.floor(size / count);
  const extra = size % count;
  const parts: Part[] = [];
  let start = 0;
  for (let index = 0; index < count; index++) {
    const end = start + small + (index < extra ? 1 : 0);
    parts.push({ name: partName(name, index, count), start, end });
    start = end;
  }
  return { parts };
}

/** "movie.bin.002" → { base: "movie.bin", number: 2 }. A name without a number at the end → null. */
export function partNumber(name: string) {
  const match = /^(.+)\.(\d{1,6})$/.exec(name);
  return match ? { base: match[1], number: Number(match[2]) } : null;
}

export type JoinPlan<T> = { name: string; parts: T[] } | { problem: string };

/** Puts parts in order by the number at the end of their names and checks none are missing
 * or added twice. Numbering may start at 0 or 1. */
export function orderParts<T extends { name: string }>(files: T[]): JoinPlan<T> {
  if (!files.length) return { problem: "Add the parts of a file." };
  const numbered: { file: T; base: string; number: number }[] = [];
  for (const file of files) {
    const found = partNumber(file.name);
    if (!found) return { problem: `${file.name} doesn't end in a part number like .001, so Alloo can't tell where it goes.` };
    numbered.push({ file, ...found });
  }
  const bases = [...new Set(numbered.map((entry) => entry.base))];
  if (bases.length > 1) return { problem: `These parts come from different files: ${bases.slice(0, 3).join(", ")}${bases.length > 3 ? " and more" : ""}. Add the parts of one file at a time.` };
  numbered.sort((a, b) => a.number - b.number);
  const first = numbered[0].number;
  if (first > 1) return { problem: `Part .001 is missing: the first part you added is ${numbered[0].file.name}.` };
  for (let index = 1; index < numbered.length; index++) {
    const previous = numbered[index - 1];
    const current = numbered[index];
    if (current.number === previous.number) return { problem: `Part ${partSuffix(current.number)} was added twice (${previous.file.name} and ${current.file.name}). Remove one and try again.` };
    if (current.number !== previous.number + 1) {
      const missing = current.number - previous.number - 1;
      const from = partSuffix(previous.number + 1);
      return { problem: missing === 1
        ? `Part ${from} is missing. Add it to put the file back together.`
        : `Parts ${from} to ${partSuffix(current.number - 1)} are missing. Add them to put the file back together.` };
    }
  }
  if (numbered.length === 1) return { problem: `Only one part (${numbered[0].file.name}) was added. Add the other parts too.` };
  return { name: bases[0], parts: numbered.map((entry) => entry.file) };
}

/** ".001" style text for a part number. */
function partSuffix(number: number) {
  return "." + String(number).padStart(3, "0");
}
