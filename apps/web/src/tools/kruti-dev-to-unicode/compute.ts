import { krutiToUnicode, unicodeToKruti } from "../../lib/kruti-dev";

export type KrutiMode = "to-unicode" | "to-kruti";
export interface KrutiSettings { mode: KrutiMode }

export const compute = ([text]: string[], { mode }: KrutiSettings) =>
  mode === "to-kruti" ? unicodeToKruti(text) : krutiToUnicode(text);
