/** Errors from the page drawer, kept apart so pages can check them without loading the engine wrapper. */

/** Why a PDF could not be opened or drawn. */
export type PdfRenderErrorCode =
  | "password-needed" | "wrong-password" | "damaged" | "unsupported" | "too-large" | "no-memory" | "argument";

/** Status codes from alloo_pdfrender.h. */
export const statusCodes: Record<number, PdfRenderErrorCode> = {
  [-1]: "damaged", [-2]: "password-needed", [-3]: "wrong-password", [-4]: "unsupported",
  [-5]: "too-large", [-6]: "no-memory", [-7]: "argument",
};

const messages: Record<PdfRenderErrorCode, string> = {
  "password-needed": "This PDF is locked with a password.",
  "wrong-password": "That password doesn't open this PDF.",
  damaged: "This file could not be read as a PDF. It may be damaged.",
  unsupported: "This PDF uses a kind of lock that can't be opened here.",
  "too-large": "That picture would be too big. Choose a lower DPI or a smaller size.",
  "no-memory": "There isn't enough memory for this. Choose a lower DPI or close other tabs.",
  argument: "That page could not be drawn.",
};

export class PdfRenderError extends Error {
  constructor(readonly code: PdfRenderErrorCode) {
    super(messages[code]);
    this.name = "PdfRenderError";
  }
}
