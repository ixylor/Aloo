import { cleanText, type CleanOptions } from "../../lib/clean-text";

export const compute = ([text]: string[], options: CleanOptions) => cleanText(text, options);
