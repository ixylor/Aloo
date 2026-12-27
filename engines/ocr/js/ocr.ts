/**
 * The text reader (engines/ocr: Tesseract's line reader and Leptonica, C++ compiled to
 * WebAssembly). Set it up once with language files (init), then read pictures (recognize):
 * each call returns the words with their boxes and the page's plain text.
 */

import { OcrError, statusCodes as codes } from "./errors";

export { OcrError, type OcrErrorCode } from "./errors";

interface OcrExports extends WebAssembly.Exports {
  memory: WebAssembly.Memory;
  _initialize(): void;
  alloo_alloc(size: number): number;
  alloo_free(pointer: number): void;
  alloo_ocr_init(languages: number, names: number, data: number, lengths: number, count: number): number;
  alloo_ocr_recognize(pixels: number, width: number, height: number, bytesPerPixel: number, stride: number,
    dpi: number, layout: number): number;
  alloo_ocr_result(): number;
  alloo_ocr_result_size(): number;
  alloo_ocr_words_text(): number;
  alloo_ocr_words_text_size(): number;
  alloo_ocr_text(kind: number): number;
  alloo_ocr_text_data(): number;
  alloo_ocr_release(): void;
  alloo_ocr_close(): void;
  alloo_ocr_message(): number;
}

/** ALLOO_OCR_MAX_PIXELS and ALLOO_OCR_MAX_SIDE. */
export const maxOcrPixels = 64 * 1024 * 1024;
export const maxOcrSide = 32768;
/** ALLOO_OCR_MAX_MODELS and ALLOO_OCR_MAX_MODEL_BYTES. */
export const maxModels = 8;
export const maxModelBytes = 64 * 1024 * 1024;
const wordFields = 13;

/** How the text is laid out (Tesseract's page segmentation modes 3, 4, 6, 7 and 11). */
export type OcrLayout = "auto" | "column" | "block" | "line" | "sparse";
const layouts: Record<OcrLayout, number> = { auto: 3, column: 4, block: 6, line: 7, sparse: 11 };

/** A word found in a picture; boxes are in pixels from the top left corner. */
export interface OcrWord {
  text: string;
  left: number;
  top: number;
  right: number;
  bottom: number;
  /** 0 to 100. */
  confidence: number;
  /** Line number from 0, in reading order. */
  line: number;
  /** The line's baseline through this word. */
  baseline: { x1: number; y1: number; x2: number; y2: number };
  /** True for the first word of a paragraph. */
  paragraphStart: boolean;
}

export interface OcrPage { words: OcrWord[]; text: string }

/** Gray (1 byte a pixel) or RGBA (4 bytes a pixel) pixels, rows top to bottom with no padding. */
export interface OcrPicture { width: number; height: number; channels: 1 | 4; data: Uint8Array | Uint8ClampedArray }

function imports(module: WebAssembly.Module, memory: () => WebAssembly.Memory): WebAssembly.Imports {
  const unsupported = () => 52; // ENOSYS
  const wasi: Record<string, (...args: never[]) => unknown> = {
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
    proc_exit: () => { throw new Error("The text reader stopped unexpectedly."); },
  };
  // Any other system call (folders, files) is not available: there are no files.
  for (const { module: name, name: field, kind } of WebAssembly.Module.imports(module)) {
    if (name === "wasi_snapshot_preview1" && kind === "function" && !wasi[field]) wasi[field] = unsupported;
  }
  return { wasi_snapshot_preview1: wasi };
}

const languagePattern = /^[A-Za-z0-9_]{1,31}(\+[A-Za-z0-9_]{1,31})*$/;

export async function createOcrEngine(bytes: Uint8Array | ArrayBuffer) {
  // After a trap the instance state is unknown: drop it, start a fresh one from the same
  // compiled module and set it up again with the same language files.
  const module = await WebAssembly.compile(bytes instanceof ArrayBuffer ? bytes : Uint8Array.from(bytes));
  let wasm: OcrExports | null = null;
  let ready = false;
  let setup: { languages: string; models: [string, Uint8Array][] } | null = null;

  function current() {
    if (!wasm) {
      let instance: WebAssembly.Instance | undefined;
      instance = new WebAssembly.Instance(module, imports(module, () => (instance!.exports as OcrExports).memory));
      const exports = instance.exports as OcrExports;
      exports._initialize();
      wasm = exports;
      ready = false;
    }
    return wasm;
  }

  function call<T>(run: (exports: OcrExports) => T): T {
    const exports = current();
    try {
      return run(exports);
    } catch (error) {
      if (error instanceof OcrError) throw error;
      if (wasm === exports) wasm = null;
      // WebAssembly traps (an internal check, or memory running out) start afresh next time.
      throw new OcrError(error instanceof RangeError ? "no-memory" : "failed");
    }
  }

  function check(exports: OcrExports, status: number) {
    if (status < 0) {
      // The engine closes its reader on these failures.
      if (status === -3 || status === -6) ready = false;
      throw new OcrError(codes[status] ?? "failed");
    }
    return status;
  }

  function allocate(exports: OcrExports, size: number) {
    const pointer = exports.alloo_alloc(Math.max(1, size)) >>> 0;
    if (!pointer) throw new OcrError("no-memory");
    return pointer;
  }

  function cString(exports: OcrExports, text: string, owned: number[]) {
    const encoded = new TextEncoder().encode(text);
    const pointer = allocate(exports, encoded.length + 1);
    owned.push(pointer);
    const view = new Uint8Array(exports.memory.buffer, pointer, encoded.length + 1);
    view.set(encoded);
    view[encoded.length] = 0;
    return pointer;
  }

  function setUp(exports: OcrExports) {
    if (!setup) throw new OcrError("not-ready");
    const owned: number[] = [];
    try {
      const count = setup.models.length;
      const languages = cString(exports, setup.languages, owned);
      const names = allocate(exports, count * 4); owned.push(names);
      const data = allocate(exports, count * 4); owned.push(data);
      const lengths = allocate(exports, count * 4); owned.push(lengths);
      setup.models.forEach(([name, model], index) => {
        const namePointer = cString(exports, name, owned);
        const pointer = allocate(exports, model.length);
        owned.push(pointer);
        new Uint8Array(exports.memory.buffer, pointer, model.length).set(model);
        const view = new DataView(exports.memory.buffer);
        view.setUint32(names + index * 4, namePointer, true);
        view.setUint32(data + index * 4, pointer, true);
        view.setUint32(lengths + index * 4, model.length, true);
      });
      check(exports, exports.alloo_ocr_init(languages, names, data, lengths, count));
      ready = true;
    } finally {
      for (const pointer of owned) exports.alloo_free(pointer);
    }
  }

  function readString(exports: OcrExports, pointer: number, length: number) {
    if (!pointer || length <= 0) return "";
    return new TextDecoder().decode(new Uint8Array(exports.memory.buffer, pointer >>> 0, length));
  }

  return {
    /**
     * Sets up the reader for `languages` ("eng", "hin" or "eng+hin"); `models` maps each language
     * name to its .traineddata file.
     */
    init(languages: string, models: Record<string, Uint8Array>) {
      if (!languagePattern.test(languages) || languages.length > 63) throw new OcrError("argument");
      const entries = Object.entries(models);
      if (!entries.length || entries.length > maxModels) throw new OcrError("argument");
      for (const [name, model] of entries) {
        if (!/^[A-Za-z0-9_]{1,31}$/.test(name) || !model.length || model.length > maxModelBytes) {
          throw new OcrError("argument");
        }
      }
      for (const name of languages.split("+")) if (!models[name]) throw new OcrError("bad-model");
      setup = { languages, models: entries };
      call((exports) => setUp(exports));
    },

    /** Reads the text in a picture. `dpi` is its resolution (300 when unknown). */
    recognize(picture: OcrPicture, options: { dpi?: number; layout?: OcrLayout } = {}): OcrPage {
      const { width, height, channels, data } = picture;
      if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 ||
        (channels !== 1 && channels !== 4) || data.length < width * height * channels) {
        throw new OcrError("argument");
      }
      if (width > maxOcrSide || height > maxOcrSide || width * height > maxOcrPixels) throw new OcrError("too-large");
      const dpi = Math.round(options.dpi ?? 300);
      const layout = layouts[options.layout ?? "auto"];
      if (layout === undefined) throw new OcrError("argument");
      return call((exports) => {
        if (!ready) setUp(exports);
        const size = width * height * channels;
        const pixels = allocate(exports, size);
        let count: number;
        try {
          new Uint8Array(exports.memory.buffer, pixels, size).set(data.subarray(0, size));
          count = check(exports, exports.alloo_ocr_recognize(pixels, width, height, channels, width * channels, dpi, layout));
        } finally {
          exports.alloo_free(pixels);
        }
        try {
          const fields = new Int32Array(exports.memory.buffer, exports.alloo_ocr_result() >>> 0, count * wordFields).slice();
          const textBytes = new Uint8Array(exports.memory.buffer, exports.alloo_ocr_words_text() >>> 0,
            exports.alloo_ocr_words_text_size()).slice();
          const decoder = new TextDecoder();
          const words: OcrWord[] = [];
          for (let i = 0; i < count; i++) {
            const f = fields.subarray(i * wordFields, (i + 1) * wordFields);
            const start = f[6]!, length = f[7]!;
            if (start < 0 || length < 0 || start + length > textBytes.length) throw new OcrError("failed");
            words.push({
              text: decoder.decode(textBytes.subarray(start, start + length)),
              left: f[0]!, top: f[1]!, right: f[2]!, bottom: f[3]!, confidence: f[4]!, line: f[5]!,
              baseline: { x1: f[8]!, y1: f[9]!, x2: f[10]!, y2: f[11]! }, paragraphStart: f[12] === 1,
            });
          }
          const textLength = check(exports, exports.alloo_ocr_text(0));
          const text = readString(exports, exports.alloo_ocr_text_data(), textLength);
          return { words, text };
        } finally {
          exports.alloo_ocr_release();
        }
      });
    },

    /** Reads a picture and returns hOCR (HTML with each word's box). */
    hocr(picture: OcrPicture, options: { dpi?: number; layout?: OcrLayout } = {}): string {
      const { width, height, channels, data } = picture;
      if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 ||
        (channels !== 1 && channels !== 4) || data.length < width * height * channels) {
        throw new OcrError("argument");
      }
      if (width > maxOcrSide || height > maxOcrSide || width * height > maxOcrPixels) throw new OcrError("too-large");
      const layout = layouts[options.layout ?? "auto"];
      if (layout === undefined) throw new OcrError("argument");
      return call((exports) => {
        if (!ready) setUp(exports);
        const size = width * height * channels;
        const pixels = allocate(exports, size);
        try {
          new Uint8Array(exports.memory.buffer, pixels, size).set(data.subarray(0, size));
          check(exports, exports.alloo_ocr_recognize(pixels, width, height, channels, width * channels,
            Math.round(options.dpi ?? 300), layout));
        } finally {
          exports.alloo_free(pixels);
        }
        try {
          const length = check(exports, exports.alloo_ocr_text(1));
          return readString(exports, exports.alloo_ocr_text_data(), length);
        } finally {
          exports.alloo_ocr_release();
        }
      });
    },

    /** The engine's last message, for tests. */
    message(): string {
      if (!wasm) return "";
      const pointer = wasm.alloo_ocr_message() >>> 0;
      const bytes = new Uint8Array(wasm.memory.buffer, pointer);
      const end = bytes.indexOf(0);
      return new TextDecoder().decode(bytes.subarray(0, end < 0 ? 0 : end));
    },

    /** Closes the reader and forgets the language files. */
    dispose() {
      if (wasm) {
        try {
          wasm.alloo_ocr_close();
        } catch {
          // a trapped instance is dropped below anyway
        }
      }
      wasm = null;
      ready = false;
      setup = null;
    },
  };
}

export type OcrEngine = Awaited<ReturnType<typeof createOcrEngine>>;
