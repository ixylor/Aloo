/**
 * The page editor (engines/pdfedit: qpdf, C++ compiled to WebAssembly). Opens PDFs and writes
 * new ones made of chosen pages, so merging, keeping, removing and turning pages are all one
 * call: write a list of pages. Also unlocks and protects PDFs with passwords, repairs damaged
 * ones and removes document details (one-shot calls that take a whole file), and makes PDFs
 * smaller by swapping pictures for smaller JPEGs (compressOpen … compressWrite). Also opens PDFs
 * with their password and blank pages for the page organizer, flattens forms, and reads every
 * picture in a PDF to save it (picturesOpen, pictureData, pictureMask). Draws marks over pages
 * (stamp: watermarks, page numbers), crops pages, and puts several pages on each sheet (nUp).
 */

interface PdfEditExports extends WebAssembly.Exports {
  memory: WebAssembly.Memory;
  _initialize(): void;
  alloo_alloc(size: number): number;
  alloo_free(pointer: number): void;
  alloo_pdfedit_open(data: number, length: number): number;
  alloo_pdfedit_pages(document: number): number;
  alloo_pdfedit_close(document: number): void;
  alloo_pdfedit_write(documents: number, pages: number, turns: number, count: number): number;
  alloo_pdfedit_output(): number;
  alloo_pdfedit_output_size(): number;
  alloo_pdfedit_output_free(): void;
  alloo_pdfedit_message(): number;
  alloo_pdfedit_lock_state(data: number, length: number): number;
  alloo_pdfedit_unlock(data: number, length: number, password: number, passwordLength: number): number;
  alloo_pdfedit_protect(data: number, length: number, password: number, passwordLength: number, allow: number): number;
  alloo_pdfedit_repair(data: number, length: number, fixed: number): number;
  alloo_pdfedit_details(data: number, length: number): number;
  alloo_pdfedit_remove_details(data: number, length: number, thumbnails: number): number;
  alloo_pdfedit_compress_open(data: number, length: number): number;
  alloo_pdfedit_image_info(index: number, info: number): number;
  alloo_pdfedit_image_read(index: number): number;
  alloo_pdfedit_image_replace(index: number, jpeg: number, length: number, width: number, height: number): number;
  alloo_pdfedit_compress_reset(): number;
  alloo_pdfedit_compress_write(): number;
  alloo_pdfedit_compress_close(): void;
  alloo_pdfedit_open_password(data: number, length: number, password: number, passwordLength: number): number;
  alloo_pdfedit_open_blank(width: number, height: number): number;
  alloo_pdfedit_page_size(document: number, page: number, size: number): number;
  alloo_pdfedit_flatten(data: number, length: number, flattened: number): number;
  alloo_pdfedit_text_layer(data: number, length: number, password: number, passwordLength: number, layer: number, layerLength: number): number;
  alloo_pdfedit_pictures_open(data: number, length: number): number;
  alloo_pdfedit_picture_info(index: number, info: number): number;
  alloo_pdfedit_image_mask(index: number): number;
  alloo_pdfedit_page_sizes(data: number, length: number): number;
  alloo_pdfedit_stamp(data: number, length: number, stamp: number, stampLength: number): number;
  alloo_pdfedit_crop(data: number, length: number, boxes: number, count: number): number;
  alloo_pdfedit_n_up(data: number, length: number, sheetWidth: number, sheetHeight: number, sheets: number,
    slots: number, boxes: number, count: number, border: number): number;
}

/** Status codes from enum alloo_pdfedit_status (alloo_pdfedit.h). */
export const pdfEditStatus = {
  ok: 0, damaged: -1, encrypted: -2, argument: -3, memory: -4, limit: -5, failed: -6,
  wrongPassword: -7, unrepairable: -8,
} as const;

/** enum alloo_pdfedit_lock: no protection, limits only (opens without a password), or a password to open. */
export type LockState = "none" | "limits" | "password";
const lockStates: LockState[] = ["none", "limits", "password"];

/** ALLOO_PDFEDIT_MAX_PASSWORD, in UTF-8 bytes. */
export const maxPasswordBytes = 1024;

/** What repair fixed: the file's index (cross-reference table) and/or other damage. */
export interface RepairResult { bytes: Uint8Array; pages: number; index: boolean; other: boolean }

/** Details found by details(): document information entries, XMP size, application data, thumbnails. */
export interface PdfDetails {
  info: { key: string; value: string }[];
  xmpBytes: number | null;
  pieceInfo: boolean;
  thumbnails: number;
}

/**
 * A picture that can be made smaller (see alloo_pdfedit_image_info). "jpeg" pictures are read as
 * the JPEG file they hold; "pixels" pictures as width × height × components bytes.
 */
export interface PdfPicture {
  index: number;
  kind: "jpeg" | "pixels";
  width: number;
  height: number;
  components: 1 | 3;
  storedBytes: number;
  /** The largest page that shows it, in points (1/72 inch). */
  pageWidth: number;
  pageHeight: number;
}

/** Why a picture in a PDF cannot be saved (enum alloo_pdfedit_skip). */
export type SkipReason = "jpeg2000" | "jbig2" | "cmyk" | "other" | "too-large";
const skipReasons: (SkipReason | null)[] = [null, "jpeg2000", "jbig2", "cmyk", "other", "too-large"];

/**
 * A picture found by picturesOpen. "jpeg" pictures are read as the JPEG file they hold, "pixels"
 * ones as width × height × components bytes (with an 8-bit mask of maskWidth × maskHeight when
 * hasMask); kind null means it cannot be read, for `skipped`.
 */
export interface SavedPicture {
  index: number;
  kind: "jpeg" | "pixels" | null;
  width: number;
  height: number;
  components: 1 | 3;
  storedBytes: number;
  skipped: SkipReason | null;
  hasMask: boolean;
  maskWidth: number;
  maskHeight: number;
  /** The first page that shows it, from 1. */
  page: number;
}

/** ALLOO_PDFEDIT_MIN_PAGE_SIDE and ALLOO_PDFEDIT_MAX_PAGE_SIDE, in points. */
export const minPageSide = 3;
export const maxPageSide = 14400;

/** Content for one page of a text layer (see textLayer). */
export interface TextLayerPage { page: number; width: number; height: number; content: Uint8Array }

/** ALLOO_PDFEDIT_MAX_LAYER. */
export const maxLayerBytes = 256 * 1024 * 1024;

/** A page's size in points as it is shown (its crop box, turned by its rotation). */
export interface PageSize { width: number; height: number }

/**
 * A picture for a stamp (enum alloo_pdfedit_stamp_picture): a JPEG kept as it is, or RGBA pixels
 * (rows top to bottom) whose see-through parts become a soft mask.
 */
export type StampPicture =
  | { kind: "jpeg"; width: number; height: number; components: 1 | 3; bytes: Uint8Array }
  | { kind: "rgba"; width: number; height: number; pixels: Uint8Array };

/**
 * Marks to draw over pages (see alloo_pdfedit_stamp). `levels` (0 clear to 1 solid) are the
 * graphics states /AllooA0, /AllooA1 …, `pictures` the images /AllooP0, /AllooP1 …; each page's
 * `content` (PDF page content, one byte per character) is drawn on the page as shown, in points
 * from its bottom left corner, and may also use the font /AllooF (Helvetica, WinAnsiEncoding).
 */
export interface Stamp {
  levels?: number[];
  pictures?: StampPicture[];
  pages: { page: number; content: string }[];
}

/** ALLOO_PDFEDIT_MAX_STAMP_ALPHAS and ALLOO_PDFEDIT_MAX_STAMP_PICTURES. */
export const maxStampLevels = 64;
export const maxStampPictures = 16;

/** A crop box on a page as shown, in points from its bottom left corner. */
export interface CropBox { page: number; left: number; bottom: number; right: number; top: number }

/** Pages per sheet: where page `page` (from 0) goes on sheet `sheet` (from 0), in points from the bottom left. */
export interface SheetPlace { sheet: number; page: number; x: number; y: number; width: number; height: number }
export interface SheetLayout { sheetWidth: number; sheetHeight: number; sheets: number; places: SheetPlace[]; border?: number }

/** A written file and its page count. */
export interface PdfOutput { bytes: Uint8Array; pages: number }

/** ALLOO_PDFEDIT_MAX_DOCUMENTS and ALLOO_PDFEDIT_MAX_PAGES. */
export const maxOpenDocuments = 64;
export const maxWrittenPages = 100000;
/** Largest PDF the engine takes (WebAssembly memory is 4 GB, and the file is held twice). */
export const maxPdfBytes = 1024 ** 3;

export type Turn = 0 | 90 | 180 | 270;

/** One page of the file to write: `page` (counted from 0) of an open `document`. */
export interface PageChoice {
  document: number;
  page: number;
  turn?: Turn;
}

const messages: Record<number, string> = {
  [pdfEditStatus.damaged]: "This file could not be read as a PDF. It may be damaged.",
  [pdfEditStatus.encrypted]: "This PDF has a password. Unlock it first.",
  [pdfEditStatus.argument]: "Those pages are not in the PDF.",
  [pdfEditStatus.memory]: "This PDF needs more memory than the browser allows. Try a smaller file.",
  [pdfEditStatus.limit]: "Too many PDFs or pages at once. Try fewer.",
  [pdfEditStatus.failed]: "The PDF could not be made.",
  [pdfEditStatus.wrongPassword]: "That password doesn't open this PDF.",
  [pdfEditStatus.unrepairable]: "This PDF is too damaged to repair. No pages could be found in it.",
};

export class PdfEditError extends Error {
  /** The engine's own description, for logs and tests (not shown to people). */
  readonly detail: string;
  constructor(readonly status: number, detail = "") {
    super(messages[status] ?? messages[pdfEditStatus.failed]);
    this.name = "PdfEditError";
    this.detail = detail;
  }
}

/** The bytes alloo_pdfedit_stamp reads (see alloo_pdfedit.h). */
export function stampBytes({ levels = [], pictures = [], pages }: Stamp) {
  if (levels.length > maxStampLevels || pictures.length > maxStampPictures) {
    throw new PdfEditError(pdfEditStatus.limit, "Too many see-through levels or pictures.");
  }
  let size = 8 + levels.length * 4;
  for (const picture of pictures) size += 20 + (picture.kind === "jpeg" ? picture.bytes.length : picture.pixels.length);
  for (const { content } of pages) size += 8 + content.length;
  if (size > maxLayerBytes) throw new PdfEditError(pdfEditStatus.limit, "The marks are too large.");
  const bytes = new Uint8Array(size);
  const view = new DataView(bytes.buffer);
  let at = 0;
  const u32 = (value: number) => { view.setUint32(at, value, true); at += 4; };
  u32(levels.length);
  for (const level of levels) u32(Math.round(Math.min(1, Math.max(0, level)) * 1000));
  u32(pictures.length);
  for (const picture of pictures) {
    const data = picture.kind === "jpeg" ? picture.bytes : picture.pixels;
    u32(picture.kind === "jpeg" ? 1 : 2);
    u32(picture.width);
    u32(picture.height);
    u32(picture.kind === "jpeg" ? picture.components : 4);
    u32(data.length);
    bytes.set(data, at);
    at += data.length;
  }
  for (const { page, content } of pages) {
    u32(page);
    u32(content.length);
    for (let i = 0; i < content.length; i++) {
      const code = content.charCodeAt(i);
      if (code > 0xff) throw new PdfEditError(pdfEditStatus.argument, "Page marks must be single-byte text.");
      bytes[at++] = code;
    }
  }
  return bytes;
}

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
      random_get(buffer: number, length: number) {
        // Keys, salts and AES starting blocks for protected PDFs.
        for (let at = 0; at < length; at += 65536) {
          crypto.getRandomValues(new Uint8Array(memory().buffer, buffer + at, Math.min(65536, length - at)));
        }
        return 0;
      },
      fd_close: () => 0,
      fd_seek: () => 70, // ESPIPE: there is no seekable stream.
      fd_fdstat_get: unsupported,
      fd_fdstat_set_flags: unsupported,
      fd_prestat_get: () => 8, // EBADF: no folders are shared with the engine.
      fd_prestat_dir_name: () => 8,
      path_open: () => 44, // ENOENT: there are no files.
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

function start(instance: WebAssembly.Instance) {
  const exports = instance.exports as PdfEditExports;
  exports._initialize();
  return exports;
}

export async function createPdfEditEngine(bytes: Uint8Array | ArrayBuffer) {
  // After a trap the instance state is unknown: drop it (and every open document) and start a
  // fresh one from the same compiled module on the next call.
  const module = await WebAssembly.compile(bytes instanceof ArrayBuffer ? bytes : Uint8Array.from(bytes));
  let wasm: PdfEditExports | null = null;
  let restarts = 0;

  function current() {
    if (!wasm) {
      let instance: WebAssembly.Instance | undefined;
      instance = new WebAssembly.Instance(module, imports(() => (instance!.exports as PdfEditExports).memory));
      wasm = start(instance);
      restarts++;
    }
    return wasm;
  }
  current();

  function call<T>(run: (exports: PdfEditExports) => T): T {
    const exports = current();
    try {
      return run(exports);
    } catch (error) {
      if (error instanceof PdfEditError) throw error;
      if (wasm === exports) wasm = null;
      throw new Error("The PDF engine stopped unexpectedly. Try again.", { cause: error });
    }
  }

  function message(exports: PdfEditExports) {
    const pointer = exports.alloo_pdfedit_message();
    const memory = new Uint8Array(exports.memory.buffer);
    let end = pointer;
    while (end < memory.length && memory[end] !== 0) end++;
    return new TextDecoder().decode(memory.subarray(pointer, end));
  }

  function allocate(exports: PdfEditExports, size: number) {
    const pointer = exports.alloo_alloc(size) >>> 0;
    if (!pointer) throw new PdfEditError(pdfEditStatus.memory);
    return pointer;
  }

  /** Documents are numbered per engine instance; a restart forgets them all. */
  const opened = new Map<number, number>();

  function handle(document: number) {
    const number = opened.get(document);
    if (number === undefined) throw new PdfEditError(pdfEditStatus.argument, "The document is not open.");
    return number;
  }

  let nextId = 1;

  /**
   * Copies `data` (and the password, as UTF-8) into the engine for one job, runs it and takes
   * the output. The password's copy in engine memory is overwritten before it is freed, and is
   * never part of an error.
   */
  function oneShot<T>(data: Uint8Array, password: string | null,
    run: (exports: PdfEditExports, data: number, password: number, passwordLength: number) => number,
    take: (exports: PdfEditExports, result: number, output: Uint8Array) => T) {
    if (data.length > maxPdfBytes) throw new PdfEditError(pdfEditStatus.limit, "The file is too large.");
    const secret = password === null ? new Uint8Array(0) : new TextEncoder().encode(password);
    if (secret.length > maxPasswordBytes) {
      secret.fill(0);
      throw new PdfEditError(pdfEditStatus.argument, "The password is too long.");
    }
    try {
      return call((exports) => {
        const pointer = allocate(exports, data.length);
        let key = 0;
        try {
          new Uint8Array(exports.memory.buffer, pointer, data.length).set(data);
          key = allocate(exports, secret.length + 1);
          new Uint8Array(exports.memory.buffer, key, secret.length + 1).set(secret);
          const result = run(exports, pointer, key, secret.length);
          if (result < 0) {
            let detail = message(exports);
            if (password && detail.includes(password)) detail = "";
            throw new PdfEditError(result, detail);
          }
          const output = exports.alloo_pdfedit_output();
          const length = exports.alloo_pdfedit_output_size();
          const bytes = new Uint8Array(exports.memory.buffer, output, length).slice();
          exports.alloo_pdfedit_output_free();
          return take(exports, result, bytes);
        } finally {
          if (wasm === exports) {
            if (key) {
              new Uint8Array(exports.memory.buffer, key, secret.length + 1).fill(0);
              exports.alloo_free(key);
            }
            exports.alloo_free(pointer);
          }
        }
      });
    } finally {
      secret.fill(0);
    }
  }

  function pictureList(exports: PdfEditExports, count: number): PdfPicture[] {
    const block = allocate(exports, 7 * 4);
    try {
      return Array.from({ length: count }, (_, index) => {
        const status = exports.alloo_pdfedit_image_info(index, block);
        if (status !== pdfEditStatus.ok) throw new PdfEditError(status, message(exports));
        const view = new DataView(exports.memory.buffer, block, 7 * 4);
        const value = (at: number) => view.getUint32(at * 4, true);
        return {
          index, kind: value(0) === 1 ? "jpeg" : "pixels", width: value(1), height: value(2),
          components: value(3) === 1 ? 1 : 3, storedBytes: value(4), pageWidth: value(5), pageHeight: value(6),
        } satisfies PdfPicture;
      });
    } finally {
      if (wasm === exports) exports.alloo_free(block);
    }
  }

  function parseDetails(text: string): PdfDetails {
    const details: PdfDetails = { info: [], xmpBytes: null, pieceInfo: false, thumbnails: 0 };
    for (const line of text.split("\n")) {
      const [kind, first = "", second = ""] = line.split("\t");
      if (kind === "info") details.info.push({ key: first, value: second });
      else if (kind === "xmp") details.xmpBytes = Number(first) || 0;
      else if (kind === "pieceinfo") details.pieceInfo = true;
      else if (kind === "thumbnails") details.thumbnails = Number(first) || 0;
    }
    return details;
  }

  function stamp(number: number) {
    const id = nextId++;
    opened.set(id, number + restarts * 0x100000000);
    return id;
  }

  return {
    /** Reads a PDF. Returns a document id for pages, write and close. */
    open(data: Uint8Array) {
      if (data.length > maxPdfBytes) throw new PdfEditError(pdfEditStatus.limit, "The file is too large.");
      return call((exports) => {
        const pointer = allocate(exports, data.length);
        new Uint8Array(exports.memory.buffer, pointer, data.length).set(data);
        // The engine owns the bytes from here on, whatever happens.
        const number = exports.alloo_pdfedit_open(pointer, data.length);
        if (number <= 0) throw new PdfEditError(number || pdfEditStatus.failed, message(exports));
        return stamp(number);
      });
    },

    /**
     * Reads a PDF that needs a password, like open. The engine keeps a copy without the password
     * in its memory; the password is used for this call only and its copies are overwritten.
     * A wrong password throws PdfEditError with status wrongPassword.
     */
    openWithPassword(data: Uint8Array, password: string) {
      if (data.length > maxPdfBytes) throw new PdfEditError(pdfEditStatus.limit, "The file is too large.");
      const secret = new TextEncoder().encode(password);
      try {
        if (secret.length > maxPasswordBytes) throw new PdfEditError(pdfEditStatus.wrongPassword);
        return call((exports) => {
          const pointer = allocate(exports, data.length);
          let key = 0;
          try {
            key = allocate(exports, secret.length + 1);
          } catch (error) {
            exports.alloo_free(pointer);
            throw error;
          }
          try {
            new Uint8Array(exports.memory.buffer, pointer, data.length).set(data);
            new Uint8Array(exports.memory.buffer, key, secret.length + 1).set(secret);
            // The engine owns the PDF's bytes from here on, whatever happens.
            const number = exports.alloo_pdfedit_open_password(pointer, data.length, key, secret.length);
            if (number <= 0) {
              let detail = message(exports);
              if (password && detail.includes(password)) detail = "";
              throw new PdfEditError(number || pdfEditStatus.failed, detail);
            }
            return stamp(number);
          } finally {
            if (wasm === exports) {
              new Uint8Array(exports.memory.buffer, key, secret.length + 1).fill(0);
              exports.alloo_free(key);
            }
          }
        });
      } finally {
        secret.fill(0);
      }
    },

    /** A document of one empty page, `width` × `height` points, to add blank pages with. */
    openBlank(width: number, height: number) {
      const w = Math.round(width), h = Math.round(height);
      if (!(w >= minPageSide && h >= minPageSide && w <= maxPageSide && h <= maxPageSide)) {
        throw new PdfEditError(pdfEditStatus.argument, "The page size is out of range.");
      }
      return call((exports) => {
        const number = exports.alloo_pdfedit_open_blank(w, h);
        if (number <= 0) throw new PdfEditError(number || pdfEditStatus.failed, message(exports));
        return stamp(number);
      });
    },

    /** The size in points (1/72 inch) of a page as it is shown, after its own rotation. */
    pageSize(document: number, page: number) {
      const stamped = handle(document);
      return call((exports) => {
        if (Math.floor(stamped / 0x100000000) !== restarts) throw new PdfEditError(pdfEditStatus.argument, "The engine restarted.");
        const block = allocate(exports, 8);
        try {
          const status = exports.alloo_pdfedit_page_size(stamped % 0x100000000, page, block);
          if (status !== pdfEditStatus.ok) throw new PdfEditError(status, message(exports));
          const view = new DataView(exports.memory.buffer, block, 8);
          return { width: view.getUint32(0, true), height: view.getUint32(4, true) };
        } finally {
          if (wasm === exports) exports.alloo_free(block);
        }
      });
    },

    pages(document: number) {
      const stamped = handle(document);
      return call((exports) => {
        if (Math.floor(stamped / 0x100000000) !== restarts) throw new PdfEditError(pdfEditStatus.argument, "The engine restarted.");
        const count = exports.alloo_pdfedit_pages(stamped % 0x100000000);
        if (count < 0) throw new PdfEditError(count, message(exports));
        return count;
      });
    },

    close(document: number) {
      const stamped = opened.get(document);
      opened.delete(document);
      if (stamped === undefined || !wasm || Math.floor(stamped / 0x100000000) !== restarts) return;
      call((exports) => exports.alloo_pdfedit_close(stamped % 0x100000000));
    },

    /** Writes a PDF of the chosen pages, in order. The first page's document keeps its bookmarks and forms. */
    write(choices: PageChoice[]) {
      if (!choices.length) throw new PdfEditError(pdfEditStatus.argument, "No pages chosen.");
      if (choices.length > maxWrittenPages) throw new PdfEditError(pdfEditStatus.limit, "Too many pages.");
      const numbers = choices.map(({ document }) => {
        const stamped = handle(document);
        if (Math.floor(stamped / 0x100000000) !== restarts) throw new PdfEditError(pdfEditStatus.argument, "The engine restarted.");
        return stamped % 0x100000000;
      });
      return call((exports) => {
        const size = choices.length * 4;
        const block = allocate(exports, size * 3);
        try {
          const view = new DataView(exports.memory.buffer);
          choices.forEach((choice, index) => {
            view.setInt32(block + index * 4, numbers[index], true);
            view.setUint32(block + size + index * 4, choice.page, true);
            view.setInt32(block + size * 2 + index * 4, choice.turn ?? 0, true);
          });
          const status = exports.alloo_pdfedit_write(block, block + size, block + size * 2, choices.length);
          if (status !== pdfEditStatus.ok) throw new PdfEditError(status, message(exports));
          const output = exports.alloo_pdfedit_output();
          const length = exports.alloo_pdfedit_output_size();
          const result = new Uint8Array(exports.memory.buffer, output, length).slice();
          exports.alloo_pdfedit_output_free();
          return result;
        } finally {
          if (wasm === exports) exports.alloo_free(block);
        }
      });
    },

    /** Whether the PDF needs a password to open, only has limits, or has no protection. */
    lockState(data: Uint8Array): LockState {
      return oneShot(data, null, (exports, pointer) => exports.alloo_pdfedit_lock_state(pointer, data.length),
        (_exports, state) => lockStates[state] ?? "none");
    },

    /**
     * A copy with no password and no limits. `password` is the one the person typed (empty for
     * PDFs that open without one). A wrong password throws PdfEditError with status wrongPassword.
     */
    unlock(data: Uint8Array, password: string): PdfOutput {
      return oneShot(data, password, (exports, pointer, key, length) => exports.alloo_pdfedit_unlock(pointer, data.length, key, length),
        (_exports, pages, bytes) => ({ bytes, pages }));
    },

    /** A copy encrypted with AES-256 that needs `password` to open; printing and copying text as chosen. */
    protect(data: Uint8Array, password: string, allow: { print?: boolean; copy?: boolean } = {}): PdfOutput {
      if (!password) throw new PdfEditError(pdfEditStatus.argument, "A password is needed.");
      const bits = (allow.print ? 1 : 0) | (allow.copy ? 2 : 0);
      return oneShot(data, password, (exports, pointer, key, length) => exports.alloo_pdfedit_protect(pointer, data.length, key, length, bits),
        (_exports, pages, bytes) => ({ bytes, pages }));
    },

    /** Reads a damaged PDF as well as possible and writes it again cleanly. */
    repair(data: Uint8Array): RepairResult {
      let fixed = 0;
      return oneShot(data, null, (exports, pointer) => {
        const slot = allocate(exports, 4);
        try {
          const pages = exports.alloo_pdfedit_repair(pointer, data.length, slot);
          fixed = new DataView(exports.memory.buffer).getUint32(slot, true);
          return pages;
        } finally {
          exports.alloo_free(slot);
        }
      }, (_exports, pages, bytes) => ({ bytes, pages, index: (fixed & 1) !== 0, other: (fixed & 2) !== 0 }));
    },

    /**
     * A copy with filled form fields and comments drawn into the pages for good (they can no
     * longer be changed). `flattened` counts the fields and comments drawn in or dropped.
     */
    flatten(data: Uint8Array): PdfOutput & { flattened: number } {
      let flattened = 0;
      return oneShot(data, null, (exports, pointer) => {
        const slot = allocate(exports, 4);
        try {
          const pages = exports.alloo_pdfedit_flatten(pointer, data.length, slot);
          flattened = new DataView(exports.memory.buffer).getUint32(slot, true);
          return pages;
        } finally {
          exports.alloo_free(slot);
        }
      }, (_exports, pages, bytes) => ({ bytes, pages, flattened }));
    },

    /**
     * A copy with invisible text over some pages (alloo_pdfedit_text_layer), so scanned pages can
     * be searched and copied. Each page's content is drawn on the page as shown, with `width` x
     * `height` units covering it from the bottom left corner, and may use the font /AllooText.
     * A locked PDF needs its `password` and stays locked.
     */
    textLayer(data: Uint8Array, layers: TextLayerPage[], password = ""): PdfOutput {
      let size = 0;
      for (const layer of layers) size += 16 + layer.content.length;
      if (size > maxLayerBytes) throw new PdfEditError(pdfEditStatus.limit, "The text layer is too large.");
      const records = new Uint8Array(size);
      const view = new DataView(records.buffer);
      let at = 0;
      for (const { page, width, height, content } of layers) {
        view.setUint32(at, page, true);
        view.setUint32(at + 4, width, true);
        view.setUint32(at + 8, height, true);
        view.setUint32(at + 12, content.length, true);
        records.set(content, at + 16);
        at += 16 + content.length;
      }
      return oneShot(data, password, (exports, pointer, key, length) => {
        const layer = allocate(exports, Math.max(1, size));
        try {
          new Uint8Array(exports.memory.buffer, layer, size).set(records);
          return exports.alloo_pdfedit_text_layer(pointer, data.length, length ? key : 0, length, layer, size);
        } finally {
          exports.alloo_free(layer);
        }
      }, (_exports, pages, bytes) => ({ bytes, pages }));
    },

    /** Each page's size in points as it is shown. */
    pageSizes(data: Uint8Array): PageSize[] {
      return oneShot(data, null, (exports, pointer) => exports.alloo_pdfedit_page_sizes(pointer, data.length),
        (_exports, pages, bytes) => {
          const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
          if (bytes.length !== pages * 16) throw new PdfEditError(pdfEditStatus.failed, "Page sizes are cut short.");
          return Array.from({ length: pages }, (_, page) => ({
            width: view.getFloat64(page * 16, true), height: view.getFloat64(page * 16 + 8, true),
          }));
        });
    },

    /** A copy with marks drawn over pages (alloo_pdfedit_stamp); the pages' own content is kept as it is. */
    stamp(data: Uint8Array, stamp: Stamp): PdfOutput {
      const records = stampBytes(stamp);
      return oneShot(data, null, (exports, pointer) => {
        const block = allocate(exports, Math.max(1, records.length));
        try {
          new Uint8Array(exports.memory.buffer, block, records.length).set(records);
          return exports.alloo_pdfedit_stamp(pointer, data.length, block, records.length);
        } finally {
          exports.alloo_free(block);
        }
      }, (_exports, pages, bytes) => ({ bytes, pages }));
    },

    /** A copy with some pages cropped (their crop and trim boxes set); the hidden parts stay in the file. */
    crop(data: Uint8Array, boxes: CropBox[]): PdfOutput {
      if (!boxes.length) throw new PdfEditError(pdfEditStatus.argument, "No pages to crop.");
      const values = boxes.flatMap(({ page, left, bottom, right, top }) => [page, left, bottom, right, top]);
      return oneShot(data, null, (exports, pointer) => {
        const block = allocate(exports, values.length * 8);
        try {
          const view = new DataView(exports.memory.buffer, block, values.length * 8);
          values.forEach((value, index) => view.setFloat64(index * 8, value, true));
          return exports.alloo_pdfedit_crop(pointer, data.length, block, boxes.length);
        } finally {
          exports.alloo_free(block);
        }
      }, (_exports, pages, bytes) => ({ bytes, pages }));
    },

    /** Pages per sheet: a new PDF of sheets with the pages drawn on them, each fitted and centred in its place. */
    nUp(data: Uint8Array, layout: SheetLayout): PdfOutput {
      const { places } = layout;
      if (!places.length) throw new PdfEditError(pdfEditStatus.argument, "No pages to place.");
      return oneShot(data, null, (exports, pointer) => {
        const slots = allocate(exports, places.length * 8);
        let boxes = 0;
        try {
          boxes = allocate(exports, places.length * 32);
          const slotView = new DataView(exports.memory.buffer, slots, places.length * 8);
          const boxView = new DataView(exports.memory.buffer, boxes, places.length * 32);
          places.forEach(({ sheet, page, x, y, width, height }, index) => {
            slotView.setUint32(index * 8, sheet, true);
            slotView.setUint32(index * 8 + 4, page, true);
            [x, y, width, height].forEach((value, at) => boxView.setFloat64(index * 32 + at * 8, value, true));
          });
          return exports.alloo_pdfedit_n_up(pointer, data.length, layout.sheetWidth, layout.sheetHeight, layout.sheets,
            slots, boxes, places.length, layout.border ?? 0);
        } finally {
          exports.alloo_free(slots);
          if (boxes) exports.alloo_free(boxes);
        }
      }, (_exports, sheets, bytes) => ({ bytes, pages: sheets }));
    },

    /** The document details saved in the PDF (title, author, dates, XMP metadata and so on). */
    details(data: Uint8Array): PdfDetails {
      return oneShot(data, null, (exports, pointer) => exports.alloo_pdfedit_details(pointer, data.length),
        (_exports, _lines, bytes) => parseDetails(new TextDecoder().decode(bytes)));
    },

    /** A copy without document details (and without page thumbnails when asked). Pages are unchanged. */
    removeDetails(data: Uint8Array, options: { thumbnails?: boolean } = {}): PdfOutput {
      return oneShot(data, null, (exports, pointer) => exports.alloo_pdfedit_remove_details(pointer, data.length, options.thumbnails ? 1 : 0),
        (_exports, pages, bytes) => ({ bytes, pages }));
    },

    /**
     * Reads a PDF to make it smaller (one at a time; opening another closes it) and lists the
     * pictures that can be. Text, drawings, masks and other pictures are never changed.
     */
    compressOpen(data: Uint8Array): PdfPicture[] {
      if (data.length > maxPdfBytes) throw new PdfEditError(pdfEditStatus.limit, "The file is too large.");
      return call((exports) => {
        const pointer = allocate(exports, data.length);
        new Uint8Array(exports.memory.buffer, pointer, data.length).set(data);
        // The engine owns the bytes from here on, whatever happens.
        const count = exports.alloo_pdfedit_compress_open(pointer, data.length);
        if (count < 0) throw new PdfEditError(count, message(exports));
        return pictureList(exports, count);
      });
    },

    /** The picture's data: a JPEG file, or its unpacked pixels. */
    pictureData(index: number) {
      return call((exports) => {
        const length = exports.alloo_pdfedit_image_read(index);
        if (length < 0) throw new PdfEditError(length, message(exports));
        const bytes = new Uint8Array(exports.memory.buffer, exports.alloo_pdfedit_output(), length).slice();
        exports.alloo_pdfedit_output_free();
        return bytes;
      });
    },

    /** Puts a colour JPEG of width × height pixels in place of the picture. */
    replacePicture(index: number, jpeg: Uint8Array, width: number, height: number) {
      call((exports) => {
        const pointer = jpeg.length ? allocate(exports, jpeg.length) : 0;
        try {
          if (pointer) new Uint8Array(exports.memory.buffer, pointer, jpeg.length).set(jpeg);
          const status = exports.alloo_pdfedit_image_replace(index, pointer, jpeg.length, width, height);
          if (status !== pdfEditStatus.ok) throw new PdfEditError(status, message(exports));
        } finally {
          if (pointer && wasm === exports) exports.alloo_free(pointer);
        }
      });
    },

    /** Forgets every replaced picture. */
    compressReset() {
      call((exports) => {
        const count = exports.alloo_pdfedit_compress_reset();
        if (count < 0) throw new PdfEditError(count, message(exports));
      });
    },

    /** Writes the PDF as it is now, packed as tightly as possible without changing anything else. */
    compressWrite(): PdfOutput {
      return call((exports) => {
        const pages = exports.alloo_pdfedit_compress_write();
        if (pages < 0) throw new PdfEditError(pages, message(exports));
        const bytes = new Uint8Array(exports.memory.buffer, exports.alloo_pdfedit_output(), exports.alloo_pdfedit_output_size()).slice();
        exports.alloo_pdfedit_output_free();
        return { bytes, pages };
      });
    },

    compressClose() {
      if (wasm) call((exports) => exports.alloo_pdfedit_compress_close());
    },

    /**
     * Reads a PDF to save its pictures (sharing the one slot with compressOpen) and lists every
     * picture on its pages. Read each with pictureData (and pictureMask); close with picturesClose.
     */
    picturesOpen(data: Uint8Array): SavedPicture[] {
      if (data.length > maxPdfBytes) throw new PdfEditError(pdfEditStatus.limit, "The file is too large.");
      return call((exports) => {
        const pointer = allocate(exports, data.length);
        new Uint8Array(exports.memory.buffer, pointer, data.length).set(data);
        // The engine owns the bytes from here on, whatever happens.
        const count = exports.alloo_pdfedit_pictures_open(pointer, data.length);
        if (count < 0) throw new PdfEditError(count, message(exports));
        const block = allocate(exports, 10 * 4);
        try {
          return Array.from({ length: count }, (_, index) => {
            const status = exports.alloo_pdfedit_picture_info(index, block);
            if (status !== pdfEditStatus.ok) throw new PdfEditError(status, message(exports));
            const view = new DataView(exports.memory.buffer, block, 10 * 4);
            const value = (at: number) => view.getUint32(at * 4, true);
            return {
              index, kind: value(0) === 1 ? "jpeg" : value(0) === 2 ? "pixels" : null,
              width: value(1), height: value(2), components: value(3) === 1 ? 1 : 3, storedBytes: value(4),
              skipped: value(0) ? null : skipReasons[value(5)] ?? "other",
              hasMask: value(6) === 1, maskWidth: value(7), maskHeight: value(8), page: value(9),
            } satisfies SavedPicture;
          });
        } finally {
          if (wasm === exports) exports.alloo_free(block);
        }
      });
    },

    /** The picture's mask: maskWidth × maskHeight bytes, 255 for fully shown. */
    pictureMask(index: number) {
      return call((exports) => {
        const length = exports.alloo_pdfedit_image_mask(index);
        if (length < 0) throw new PdfEditError(length, message(exports));
        const bytes = new Uint8Array(exports.memory.buffer, exports.alloo_pdfedit_output(), length).slice();
        exports.alloo_pdfedit_output_free();
        return bytes;
      });
    },

    picturesClose() {
      if (wasm) call((exports) => exports.alloo_pdfedit_compress_close());
    },

    memoryBytes: () => current().memory.buffer.byteLength,
  };
}

export type PdfEditEngine = Awaited<ReturnType<typeof createPdfEditEngine>>;
