import { sortText, type SortMode } from "../../lib/text";

export interface SortSettings { mode: SortMode; numeric: boolean; ignoreCase: boolean }

const random = () => crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32;

export const compute = ([text]: string[], settings: SortSettings) => sortText(text, settings, random);
