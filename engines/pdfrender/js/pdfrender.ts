/**
 * The page drawer (engines/pdfrender: PDFium, C++ compiled to WebAssembly). Opens one PDF at a
 * time, optionally with its password, and draws pages as RGBA pictures. Passwords are copied
 * into the engine only for the open call, overwritten there before they are freed, and never
 * kept or put into an error.
 */

import { PdfRenderError, statusCodes as codes } from "./errors";

export { PdfRenderError, type PdfRenderErrorCode } from "./errors";

interface PdfRenderExports extends WebAssembly.Exports {
  memory: WebAssembly.Memory;
  _initialize(): void;
  alloo_alloc(size: number): number;
  alloo_free(pointer: number): void;
  alloo_pdfrender_open(data: number, length: number, password: number): number;
  alloo_pdfrender_page_count(): number;
  alloo_pdfrender_page_size(page: number, size: number): number;
  alloo_pdfrender_render(page: number, width: number, height: number, quarterTurns: number): number;
  alloo_pdfrender_pixels(): number;
  alloo_pdfrender_width(): number;
  alloo_pdfrender_height(): number;
  alloo_pdfrender_release(): void;
  alloo_pdfrender_close(): void;
  alloo_pdfrender_text(page: number): number;
  alloo_pdfrender_text_units(): number;
  alloo_pdfrender_text_lines(): number;
  alloo_pdfrender_text_boxes(): number;
  alloo_pdfrender_text_release(): void;
  alloo_pdfrender_words(page: number): number;
  alloo_pdfrender_pictures(page: number): number;
  alloo_pdfrender_picture_boxes(): number;
  alloo_pdfrender_pictures_release(): void;
}

/** One line of a page's text and the box around it, in points from the page's bottom left corner. */
export interface TextLine { text: string; left: number; top: number; right: number; bottom: number }

/** A box in points from the top left corner of the page as shown (after its own rotation). */
export interface ShownBox { left: number; top: number; right: number; bottom: number }

/**
 * One word of a page: its box, the height of its tallest letter as the font draws it (about the
 * font size), its line (from 0) and whether it is bold. A word with no drawn letters has a box of zeros.
 */
export interface PageWord extends ShownBox { text: string; size: number; line: number; bold: boolean }

/** ALLOO_PDFRENDER_WORD_FLOATS and ALLOO_PDFRENDER_MAX_PICTURES. */
const wordFloats = 7;
export const maxPagePictures = 4096;

/** ALLOO_PDFRENDER_MAX_PIXELS and ALLOO_PDFRENDER_MAX_SIDE. */
export const maxRenderPixels = 64 * 1024 * 1024;
export const maxRenderSide = 32768;
/** Largest PDF the engine takes, and the longest password (UTF-8 bytes). */
export const maxPdfBytes = 1024 ** 3;
export const maxPasswordBytes = 1024;

export interface PageSize { width: number; height: number }
export interface RenderedPage { width: number; height: number; pixels: Uint8ClampedArray<ArrayBuffer> }

function imports(memory: () => WebAssembly.Memory): WebAssembly.Imports {
  const unsupported = () => 52; // ENOSYS
  return {
    wasi_snapshot_preview1: {
      fd_write(_fd: number, vectors: number, count: number, written: number) {
        const view = new DataView(memory().buffer);
        let size = 0;
        for (let i = 0; i < count; i++) size += view.getUint32(vectors + i * 8 + 4, true);
        view.setUint32(written, size, true);
        return 0;
      },
      fd_read: unsupported,
      fd_close: () => 0,
      fd_seek: () => 70, // ESPIPE
      fd_fdstat_get: unsupported,
      fd_fdstat_set_flags: unsupported,
      fd_prestat_get: () => 8, // EBADF: no folders are shared with the engine.
      fd_prestat_dir_name: () => 8,
      fd_filestat_get: unsupported,
      fd_readdir: unsupported,
      path_open: () => 44, // ENOENT: there are no files.
      path_filestat_get: () => 44,
      path_remove_directory: () => 44,
      path_unlink_file: () => 44,
      random_get(buffer: number, length: number) {
        for (let at = 0; at < length; at += 65536) {
          crypto.getRandomValues(new Uint8Array(memory().buffer, buffer + at, Math.min(65536, length - at)));
        }
        return 0;
      },
      environ_sizes_get(count: number, size: number) {
        const view = new DataView(memory().buffer);
        view.setUint32(count, 0, true);
        view.setUint32(size, 0, true);
        return 0;
      },
      environ_get: () => 0,
      clock_time_get(_id: number, _precision: bigint, time: number) {
        new DataView(memory().buffer).setBigUint64(time, BigInt(Date.now()) * 1_000_000n, true);
        return 0;
      },
      proc_exit: () => { throw new Error("The PDF engine stopped unexpectedly."); },
    },
  };
}

export async function createPdfRenderEngine(bytes: Uint8Array | ArrayBuffer) {
  // After a trap (PDFium stops on some internal checks) the instance state is unknown: drop it
  // and start a fresh one from the same compiled module on the next call.
  const module = await WebAssembly.compile(bytes instanceof ArrayBuffer ? bytes : Uint8Array.from(bytes));
  let wasm: PdfRenderExports | null = null;
  /** The open file's copy in engine memory (PDFium reads it until the document is closed). */
  let file = 0;

  function current() {
    if (!wasm) {
      let instance: WebAssembly.Instance | undefined;
      instance = new WebAssembly.Instance(module, imports(() => (instance!.exports as PdfRenderExports).memory));
      const exports = instance.exports as PdfRenderExports;
      exports._initialize();
      wasm = exports;
      file = 0;
    }
    return wasm;
  }

  function call<T>(run: (exports: PdfRenderExports) => T): T {
    const exports = current();
    try {
      return run(exports);
    } catch (error) {
      if (error instanceof PdfRenderError) throw error;
      if (wasm === exports) wasm = null;
      // A malformed file can stop PDFium on an internal check; report it as damaged.
      throw new PdfRenderError("damaged");
    }
  }

  function check(status: number) {
    if (status < 0) throw new PdfRenderError(codes[status] ?? "damaged");
    return status;
  }

  function allocate(exports: PdfRenderExports, size: number) {
    const pointer = exports.alloo_alloc(size) >>> 0;
    if (!pointer) throw new PdfRenderError("no-memory");
    return pointer;
  }

  function closeFile(exports: PdfRenderExports) {
    exports.alloo_pdfrender_close();
    if (file) exports.alloo_free(file);
    file = 0;
  }

  return {
    /** Opens `data` (closing any open PDF) and returns its page count. */
    open(data: Uint8Array, password?: string): number {
      if (data.length > maxPdfBytes) throw new PdfRenderError("too-large");
      const secret = password ? new TextEncoder().encode(password) : new Uint8Array(0);
      try {
        if (secret.length > maxPasswordBytes) throw new PdfRenderError("wrong-password");
        return call((exports) => {
          closeFile(exports);
          const pointer = allocate(exports, Math.max(1, data.length));
          new Uint8Array(exports.memory.buffer, pointer, data.length).set(data);
          file = pointer;
          let secretPointer = 0;
          try {
            if (secret.length) {
              secretPointer = allocate(exports, secret.length + 1);
              const view = new Uint8Array(exports.memory.buffer, secretPointer, secret.length + 1);
              view.set(secret);
              view[secret.length] = 0;
            }
            const result = exports.alloo_pdfrender_open(pointer, data.length, secretPointer);
            if (result < 0) closeFile(exports);
            return check(result);
          } finally {
            if (secretPointer) {
              new Uint8Array(exports.memory.buffer, secretPointer, secret.length + 1).fill(0);
              exports.alloo_free(secretPointer);
            }
          }
        });
      } finally {
        secret.fill(0);
      }
    },

    pageCount(): number {
      return call((exports) => check(exports.alloo_pdfrender_page_count()));
    },

    /** The page's size in points (1/72 inch), as it is shown. */
    pageSize(page: number): PageSize {
      return call((exports) => {
        const size = allocate(exports, 8);
        try {
          check(exports.alloo_pdfrender_page_size(page, size));
          const view = new DataView(exports.memory.buffer, size, 8);
          return { width: view.getFloat32(0, true), height: view.getFloat32(4, true) };
        } finally {
          exports.alloo_free(size);
        }
      });
    },

    /** Draws a page to exactly width × height pixels (RGBA, on white). */
    render(page: number, width: number, height: number, quarterTurns: 0 | 1 | 2 | 3 = 0): RenderedPage {
      if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
        throw new PdfRenderError("argument");
      }
      if (width > maxRenderSide || height > maxRenderSide || width * height > maxRenderPixels) {
        throw new PdfRenderError("too-large");
      }
      return call((exports) => {
        check(exports.alloo_pdfrender_render(page, width, height, quarterTurns));
        try {
          const pointer = exports.alloo_pdfrender_pixels() >>> 0;
          const pixels = new Uint8ClampedArray(width * height * 4);
          pixels.set(new Uint8Array(exports.memory.buffer, pointer, pixels.length));
          return { width, height, pixels };
        } finally {
          exports.alloo_pdfrender_release();
        }
      });
    },

    /** The words of a page, line by line, in the order the PDF gives them. A scan gives no lines. */
    pageText(page: number): TextLine[] {
      return call((exports) => {
        const units = check(exports.alloo_pdfrender_text(page));
        try {
          if (!units) return [];
          const pointer = exports.alloo_pdfrender_text_units() >>> 0;
          const count = exports.alloo_pdfrender_text_lines();
          const boxes = exports.alloo_pdfrender_text_boxes() >>> 0;
          const text = new TextDecoder("utf-16le").decode(new Uint8Array(exports.memory.buffer, pointer, units * 2).slice());
          const parts = text.split("\n");
          if (parts.length !== count) throw new PdfRenderError("damaged");
          const view = new Float32Array(exports.memory.buffer.slice(boxes, boxes + count * 16));
          return parts.map((line, index) => ({
            text: line, left: view[index * 4], top: view[index * 4 + 1], right: view[index * 4 + 2], bottom: view[index * 4 + 3],
          }));
        } finally {
          exports.alloo_pdfrender_text_release();
        }
      });
    },

    /** The words of a page with their boxes and sizes, for laying the page out again. A scan gives none. */
    pageWords(page: number): PageWord[] {
      return call((exports) => {
        const units = check(exports.alloo_pdfrender_words(page));
        try {
          if (!units) return [];
          const pointer = exports.alloo_pdfrender_text_units() >>> 0;
          const count = exports.alloo_pdfrender_text_lines();
          const boxes = exports.alloo_pdfrender_text_boxes() >>> 0;
          const text = new TextDecoder("utf-16le").decode(new Uint8Array(exports.memory.buffer, pointer, units * 2).slice());
          const parts = text.split("\n");
          // Every word ends with a line break, so the last part is empty.
          if (parts.length !== count + 1 || parts[count] !== "") throw new PdfRenderError("damaged");
          const view = new Float32Array(exports.memory.buffer.slice(boxes, boxes + count * wordFloats * 4));
          return parts.slice(0, count).map((word, index) => {
            const at = index * wordFloats;
            return {
              text: word, left: view[at], top: view[at + 1], right: view[at + 2], bottom: view[at + 3],
              size: view[at + 4], line: view[at + 5], bold: view[at + 6] === 1,
            };
          });
        } finally {
          exports.alloo_pdfrender_text_release();
        }
      });
    },

    /** The boxes of the pictures drawn on a page, in drawing order. */
    pagePictures(page: number): ShownBox[] {
      return call((exports) => {
        const count = check(exports.alloo_pdfrender_pictures(page));
        try {
          if (!count) return [];
          const boxes = exports.alloo_pdfrender_picture_boxes() >>> 0;
          const view = new Float32Array(exports.memory.buffer.slice(boxes, boxes + count * 16));
          return Array.from({ length: count }, (_, index) => ({
            left: view[index * 4], top: view[index * 4 + 1], right: view[index * 4 + 2], bottom: view[index * 4 + 3],
          }));
        } finally {
          exports.alloo_pdfrender_pictures_release();
        }
      });
    },

    /** Closes the open PDF and frees its memory. */
    close(): void {
      if (wasm) call((exports) => closeFile(exports));
    },
  };
}

export type PdfRenderEngine = Awaited<ReturnType<typeof createPdfRenderEngine>>;
