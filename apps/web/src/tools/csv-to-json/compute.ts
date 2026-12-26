import { convertCsv, type Delimiter } from "../../lib/text";

export interface CsvSettings { delimiter: Delimiter | "auto"; header: boolean }

export const compute = ([text]: string[], settings: CsvSettings) => convertCsv(text, settings);
