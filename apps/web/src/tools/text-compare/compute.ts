import { diffLines } from "../../lib/text";

export const compute = ([original, changed]: string[]) => diffLines(original, changed);

const lineCount = (text: string) => text.split(/\r\n|\r|\n/).length;

/** Comparing many lines that differ takes a while, so that work goes to the worker. */
export const heavy = ([original, changed]: string[]) => lineCount(original) * lineCount(changed) > 4_000_000;
