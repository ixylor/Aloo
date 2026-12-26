import { formatJson, minifyJson, plainJsonError } from "../../lib/text";

export interface JsonSettings { minify: boolean; indent: string }

/** Throws "Line N: message" for broken JSON, so the page can point at the line. */
export function compute([text]: string[], { minify, indent }: JsonSettings) {
  const result = minify ? minifyJson(text) : formatJson(text, indent === "tab" ? "\t" : Number(indent));
  if (!result.ok) throw new Error(`Line ${result.line}: ${plainJsonError(result.error)}`);
  return result.output;
}
