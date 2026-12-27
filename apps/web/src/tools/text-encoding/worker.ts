/// <reference lib="webworker" />

import { serveTasks } from "../../../../../packages/worker-runtime/src/index";
import { readAs, writeAs, type TextEncoding } from "../../lib/table-files";

const endings = { windows: "\r\n", linux: "\n", mac: "\r" };
export type LineEnds = "keep" | keyof typeof endings;
export interface TextSave {
  encoding: TextEncoding;
  lines: LineEnds;
}

let bytes: Uint8Array | undefined;
let text: string | undefined;

serveTasks<{ open: File; read: string; save: TextSave }>(self as unknown as DedicatedWorkerGlobalScope, {
  async open(file) {
    if (file.size > 50 * 1024 * 1024) throw new Error("Choose a text file up to 50 MB.");
    bytes = new Uint8Array(await file.arrayBuffer());
  },
  read(encoding) {
    if (!bytes) throw new Error("Choose the text file again.");
    const result = readAs(bytes, encoding);
    text = result.text;
    let end = 0;
    let count = 0;
    for (const character of text) {
      if (++count > 5000) break;
      end += character.length;
    }
    return { preview: text.slice(0, end), truncated: end < text.length, encoding: result.encoding, guessed: result.guessed };
  },
  save({ encoding, lines }) {
    if (text === undefined) throw new Error("Choose the text file again.");
    const output = lines === "keep" ? text : text.replace(/\r\n|\r|\n/g, endings[lines]);
    return new Blob([writeAs(output, encoding)], { type: "text/plain" });
  },
});
