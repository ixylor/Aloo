import { convertUrlText } from "../../lib/text";

export const compute = ([text]: string[], options: { decode: boolean; whole: boolean }) => convertUrlText(text, options);
