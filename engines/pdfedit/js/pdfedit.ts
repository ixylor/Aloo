/**
 * The page editor (engines/pdfedit: qpdf, C++ compiled to WebAssembly). Opens PDFs and writes
 * new ones made of chosen pages, so merging, keeping, removing and turning pages are all one
 * call: write a list of pages.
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
}

/** Status codes from enum alloo_pdfedit_status (alloo_pdfedit.h). */
export const pdfEditStatus = {
  ok: 0, damaged: -1, encrypted: -2, argument: -3, memory: -4, limit: -5, failed: -6,
} as const;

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
        const id = nextId++;
        opened.set(id, number + restarts * 0x100000000);
        return id;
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

    memoryBytes: () => current().memory.buffer.byteLength,
  };
}

export type PdfEditEngine = Awaited<ReturnType<typeof createPdfEditEngine>>;
