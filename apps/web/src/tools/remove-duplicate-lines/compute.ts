import { dedupeLines } from "../../lib/text";

export const compute = ([text]: string[], options: { ignoreCase: boolean; trim: boolean; removeEmpty: boolean }) => dedupeLines(text, options);
export type Result = ReturnType<typeof compute>;
