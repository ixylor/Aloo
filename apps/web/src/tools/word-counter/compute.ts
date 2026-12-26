import { textStats } from "../../lib/text";

export const compute = ([text]: string[]) => textStats(text);
export type Stats = ReturnType<typeof compute>;
