import { convertJson, plainJsonError } from "../../lib/text";

export interface JsonCsvSettings { delimiter: string; header: boolean }

export function compute([text]: string[], settings: JsonCsvSettings) {
  try {
    return convertJson(text, settings);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(error instanceof SyntaxError ? `This isn't valid JSON. ${plainJsonError(message)}` : `${message} For example: [{"name": "Asha", "age": 31}]`);
  }
}
