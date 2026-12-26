/**
 * The PDF engine (engines/pdf, C compiled to WebAssembly): makes a PDF whose pages are JPEG
 * pictures, embedded as they are. The C side writes the PDF structure; the JPEG bytes never
 * pass through it, so the finished PDF is a Blob made of small pieces of structure and the
 * original pictures.
 */

interface PdfExports extends WebAssembly.Exports {
  memory: WebAssembly.Memory;
  alloo_alloc(size: number): number;
  alloo_free(pointer: number): void;
  alloo_pdf_output(): number;
  alloo_pdf_info(): number;
  alloo_pdf_jpeg_info(data: number, length: number, info: number): number;
  alloo_pdf_begin(): number;
  alloo_pdf_page_start(info: number, length: number, pageWidth: number, pageHeight: number,
    x: number, y: number, boxWidth: number, boxHeight: number): number;
  alloo_pdf_page_end(): number;
  alloo_pdf_finish(): number;
}

/** Status codes from enum alloo_pdf_status (alloo_pdf.h). */
export const pdfStatus = {
  ok: 1, more: 0, notJpeg: -1, damaged: -2, unsupported: -3, state: -4, limit: -5, argument: -6,
} as const;

/** ALLOO_PDF_MAX_PAGES */
export const maxPages = 1000;
/** Bytes read from the start of a JPEG to find its size; the whole file is read only when needed. */
export const headerBytes = 64 * 1024;

export interface JpegInfo {
  width: number;
  height: number;
  /** 1 grey, 3 colour, 4 CMYK. */
  components: number;
  adobe: boolean;
  /** Exif orientation 1–8. */
  orientation: number;
  /** Bytes up to the start of the picture data. */
  header: number;
}

/** Where a picture goes, in hundredths of a point, measured from the bottom-left corner. */
export interface PageBox {
  pageWidth: number;
  pageHeight: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

const messages: Record<number, string> = {
  [pdfStatus.notJpeg]: "This is not a JPG picture.",
  [pdfStatus.damaged]: "This picture is damaged or incomplete.",
  [pdfStatus.unsupported]: "This JPG is of a kind PDF readers can't show as it is.",
  [pdfStatus.limit]: "The PDF would be too large. Use fewer pictures.",
};

export class PdfError extends Error {
  constructor(readonly code: number, message = messages[code] ?? "Something went wrong while making the PDF. Please try again.") {
    super(message);
    this.name = "PdfError";
  }
}

/** Shown sideways: the picture's width and height swap. */
export const turnsSideways = (orientation: number) => orientation >= 5 && orientation <= 8;

export async function createPdfEngine(bytes: ArrayBuffer | ArrayBufferView) {
  const source = ArrayBuffer.isView(bytes)
    ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength).slice()
    : bytes;
  const { instance } = await WebAssembly.instantiate(source);
  const wasm = instance.exports as PdfExports;
  const infoPointer = wasm.alloo_pdf_info();
  /** Counts documents started, so an older one can't write into a newer one. */
  let latest = 0;

  function readInfo(): JpegInfo {
    const [width, height, components, adobe, orientation, header] = new Uint32Array(wasm.memory.buffer, infoPointer, 6);
    return { width, height, components, adobe: adobe === 1, orientation, header };
  }

  /** Reads a JPEG's header from bytes (a prefix is fine). Returns its details, or a status when it isn't usable. */
  function jpegInfo(data: Uint8Array): JpegInfo | number {
    const pointer = wasm.alloo_alloc(Math.max(1, data.length));
    if (!pointer) throw new PdfError(pdfStatus.limit, "This picture is too large to read.");
    try {
      new Uint8Array(wasm.memory.buffer, pointer, data.length).set(data);
      const status = wasm.alloo_pdf_jpeg_info(pointer, data.length, infoPointer);
      return status === pdfStatus.ok ? readInfo() : status;
    } finally {
      wasm.alloo_free(pointer);
    }
  }

  /** Reads a JPEG file's header: the first 64 KB, or all of it when the header is longer. */
  async function readJpeg(blob: Blob): Promise<JpegInfo | number> {
    const first = jpegInfo(new Uint8Array(await blob.slice(0, headerBytes).arrayBuffer()));
    if (first !== pdfStatus.more) return first;
    if (blob.size <= headerBytes) return pdfStatus.damaged;
    const whole = jpegInfo(new Uint8Array(await blob.arrayBuffer()));
    return whole === pdfStatus.more ? pdfStatus.damaged : whole;
  }

  function output(written: number) {
    if (written < 0) throw new PdfError(written);
    return new Uint8Array(wasm.memory.buffer, wasm.alloo_pdf_output(), written).slice();
  }

  /**
   * Starts a PDF. Add pages in order; `finish` returns the file. One document at a time:
   * starting another drops the unfinished one.
   */
  function createDocument() {
    const id = ++latest;
    const parts: BlobPart[] = [output(wasm.alloo_pdf_begin())];
    let pages = 0;
    const check = () => {
      if (id !== latest) throw new PdfError(pdfStatus.state);
    };
    return {
      get pages() { return pages; },
      /** Adds a page showing `jpeg` (whose header gave `info`) in `box`. */
      addJpeg(jpeg: Blob, info: JpegInfo, box: PageBox) {
        check();
        if (pages >= maxPages) throw new PdfError(pdfStatus.limit, `A PDF can have up to ${maxPages} pages.`);
        if (jpeg.size > 0xffffffff) throw new PdfError(pdfStatus.limit);
        const view = new Uint32Array(wasm.memory.buffer, infoPointer, 6);
        view.set([info.width, info.height, info.components, info.adobe ? 1 : 0, info.orientation, info.header]);
        const round = Math.round;
        parts.push(output(wasm.alloo_pdf_page_start(infoPointer, jpeg.size, round(box.pageWidth), round(box.pageHeight),
          round(box.x), round(box.y), round(box.width), round(box.height))));
        parts.push(jpeg);
        parts.push(output(wasm.alloo_pdf_page_end()));
        pages++;
      },
      finish() {
        check();
        parts.push(output(wasm.alloo_pdf_finish()));
        return new Blob(parts, { type: "application/pdf" });
      },
    };
  }

  return { jpegInfo, readJpeg, createDocument };
}

export type PdfEngine = Awaited<ReturnType<typeof createPdfEngine>>;
