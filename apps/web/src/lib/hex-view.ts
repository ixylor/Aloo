/** Bytes shown on one row of the hex view. */
export const rowBytes = 16;
/** Bytes read from the file at a time. */
export const pageBytes = 64 * 1024;

/** "1a2b", "0x1A2B" or " 0X1a2b " → 6699. Anything else → null. */
export function parseOffset(input: string): number | null {
  const match = /^(?:0x)?([0-9a-f]+)$/i.exec(input.trim());
  if (!match) return null;
  const value = parseInt(match[1], 16);
  return Number.isSafeInteger(value) ? value : null;
}

/** "0000001a": at least 8 hex digits, more when the file is that big. */
export function offsetText(offset: number) {
  return offset.toString(16).padStart(8, "0");
}

const hex = (byte: number) => byte.toString(16).padStart(2, "0");

/** One row: 16 bytes as hex with a wider gap after the eighth, and as text, where bytes
 * outside printable ASCII show as ".". Missing bytes at the end of a file are left blank. */
export function rowText(bytes: Uint8Array) {
  const cells: string[] = [];
  let text = "";
  for (let i = 0; i < rowBytes; i++) {
    cells.push(i < bytes.length ? hex(bytes[i]) : "  ");
    if (i < bytes.length) text += bytes[i] >= 0x20 && bytes[i] < 0x7f ? String.fromCharCode(bytes[i]) : ".";
  }
  return { hex: `${cells.slice(0, 8).join(" ")}  ${cells.slice(8).join(" ")}`.trimEnd(), text };
}

/** Rows needed for a file of this size. */
export function rowCount(size: number) {
  return Math.ceil(size / rowBytes);
}

/** Keeps the last few 64 KB pieces of a file, so scrolling back and forth does not read
 * the same bytes again, and never more than `keep` pieces at once. */
export class PageCache {
  private pages = new Map<number, Uint8Array>();
  private loading = new Map<number, Promise<Uint8Array>>();

  constructor(private file: Blob, private keep = 4) {}

  /** The piece holding byte `index * pageBytes`, if it has been read. */
  get(index: number) {
    const page = this.pages.get(index);
    if (page) {
      // Most recently used goes last, so the oldest is dropped first.
      this.pages.delete(index);
      this.pages.set(index, page);
    }
    return page;
  }

  load(index: number): Promise<Uint8Array> {
    const page = this.get(index);
    if (page) return Promise.resolve(page);
    let pending = this.loading.get(index);
    if (!pending) {
      const start = index * pageBytes;
      pending = this.file.slice(start, start + pageBytes).arrayBuffer().then((buffer) => {
        const bytes = new Uint8Array(buffer);
        this.pages.set(index, bytes);
        while (this.pages.size > this.keep) this.pages.delete(this.pages.keys().next().value!);
        return bytes;
      }).finally(() => this.loading.delete(index));
      this.loading.set(index, pending);
    }
    return pending;
  }

  /** Bytes from `start` to `end`, when every piece they need has been read; otherwise null. */
  bytes(start: number, end: number): Uint8Array | null {
    end = Math.min(end, this.file.size);
    if (end <= start) return new Uint8Array(0);
    const first = Math.floor(start / pageBytes);
    const last = Math.floor((end - 1) / pageBytes);
    if (first === last) {
      const page = this.get(first);
      return page ? page.subarray(start - first * pageBytes, end - first * pageBytes) : null;
    }
    const out = new Uint8Array(end - start);
    for (let index = first; index <= last; index++) {
      const page = this.get(index);
      if (!page) return null;
      const from = Math.max(start, index * pageBytes);
      const to = Math.min(end, (index + 1) * pageBytes);
      out.set(page.subarray(from - index * pageBytes, to - index * pageBytes), from - start);
    }
    return out;
  }

  /** Indexes of the pieces holding `start` to `end`. */
  static pagesFor(start: number, end: number) {
    const list: number[] = [];
    for (let index = Math.floor(start / pageBytes); index * pageBytes < end; index++) list.push(index);
    return list;
  }

  /** How many pieces are held now. */
  get size() {
    return this.pages.size;
  }
}
