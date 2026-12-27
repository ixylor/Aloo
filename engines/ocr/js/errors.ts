/** Errors from the text reader, kept apart so pages can check them without loading the engine wrapper. */

export type OcrErrorCode = "bad-model" | "not-ready" | "failed" | "too-large" | "no-memory" | "argument";

/** Status codes from alloo_ocr.h. */
export const statusCodes: Record<number, OcrErrorCode> = {
  [-1]: "bad-model", [-2]: "not-ready", [-3]: "failed", [-5]: "too-large", [-6]: "no-memory", [-7]: "argument",
};

const messages: Record<OcrErrorCode, string> = {
  "bad-model": "The language files could not be read. Reload the page and try again.",
  "not-ready": "The text reader is not ready. Try again.",
  failed: "The text in this picture could not be read.",
  "too-large": "This picture is too big to read. Use a smaller one.",
  "no-memory": "There isn't enough memory for this. Close other tabs and try again.",
  argument: "This picture could not be read.",
};

export class OcrError extends Error {
  constructor(readonly code: OcrErrorCode) {
    super(messages[code]);
    this.name = "OcrError";
  }
}
