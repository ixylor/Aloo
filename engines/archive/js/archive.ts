/**
 * The archive engine (engines/archive, C compiled to WebAssembly) and ZIP reading and writing
 * on top of it. Archives and files are read as Blobs a piece at a time, so a ZIP larger than
 * memory can be listed and each file in it extracted, as long as that one file fits.
 */

interface ArchiveExports extends WebAssembly.Exports {
  memory: WebAssembly.Memory;
  alloo_alloc(size: number): number;
  alloo_free(pointer: number): void;
  alloo_crc32(pointer: number, length: number, previous: number): number;
  alloo_zip_find_end(tail: number, length: number, fileSize: bigint, info: number): number;
  alloo_zip_read_end64(record: number, length: number, fileSize: bigint, info: number): number;
  alloo_zip_scratch_size(entries: number): number;
  alloo_zip_names_size(central: number, length: number, info: number): number;
  alloo_zip_read_central(central: number, length: number, info: number, records: number, names: number,
    namesCapacity: number, scratch: number, namesUsed: number): number;
  alloo_zip_check_local(local: number, length: number, record: number, value: number): number;
  alloo_zip_clean_name(name: number, length: number, utf8: number, out: number, capacity: number, status: number): number;
  alloo_inflate_size(): number;
  alloo_inflate_init(state: number, method: number, compressed: bigint, size: bigint, crc: number, budget: bigint): number;
  alloo_inflate_carry(state: number, input: bigint, output: bigint): number;
  alloo_inflate_run(state: number, input: number, length: number, result: number): number;
  alloo_inflate_window(state: number): number;
  alloo_deflate_size(): number;
  alloo_deflate_init(state: number, level: number): number;
  alloo_deflate_run(state: number, input: number, length: number, last: number, result: number): number;
  alloo_deflate_output(state: number): number;
  alloo_deflate_crc(state: number): number;
  alloo_zip_write_local(out: number, capacity: number, name: number, nameLength: number, method: number, crc: number,
    compressed: bigint, size: bigint, dosTime: number): number;
  alloo_zip_write_central(out: number, capacity: number, name: number, nameLength: number, method: number, crc: number,
    compressed: bigint, size: bigint, dosTime: number, localOffset: bigint): number;
  alloo_zip_write_end(out: number, capacity: number, entries: bigint, centralOffset: bigint, centralSize: bigint): number;
}

/** Status codes from enum alloo_zip_status (alloo_archive.h). */
export const zipStatus = {
  ok: 0, done: 1, more: 2, notZip: -1, damaged: -2, split: -3, encrypted: -4, method: -5,
  bomb: -6, tooMany: -7, crc: -8, argument: -9, tooBig: -10,
} as const;

/** Bits from enum alloo_zip_entry_flag. */
const flag = {
  directory: 1, encrypted: 2, unsupported: 4, renamed: 8, duplicate: 16, badRange: 32, utf8: 64, link: 128, zip64: 256,
} as const;

const recordSize = 64;
const infoSize = 48;
/** ALLOO_INFO_SEED: where the name table's seed goes in the info block. */
const infoSeed = 44;
const tailSize = 22 + 65535 + 20;
const zip64EndSize = 56;
const maxCentral = 16 * 1024 * 1024;
const window = 32768;
/** Pieces read from a file at a time. */
export const pieceSize = 1024 * 1024;
/** Output is gathered into pieces of this size before becoming part of a Blob. */
const stagingSize = 4 * 1024 * 1024;
/** Most data one task may produce: one call of extract, or all files of one extractEach. */
export const defaultBudget = 2 * 1024 ** 3;

const messages: Record<number, string> = {
  [zipStatus.notZip]: "This file isn't a ZIP archive, or its end is missing (it may not have finished downloading).",
  [zipStatus.damaged]: "This ZIP is damaged or incomplete, so this file can't be taken out of it.",
  [zipStatus.split]: "This ZIP is split into several parts (.z01, .z02 …). Alloo can't open split archives yet.",
  [zipStatus.encrypted]: "This ZIP is password-protected; Alloo can't open those yet.",
  [zipStatus.method]: "This file is packed in a way Alloo doesn't support yet (only the two usual ways are supported).",
  [zipStatus.bomb]: "This ZIP would unpack to an unsafe size, far more than its own (a “zip bomb”), so Alloo stopped to protect your device.",
  [zipStatus.tooMany]: "This ZIP lists too many files for Alloo to open (the limit is 500,000 files, and 16 MB for the list itself).",
  [zipStatus.crc]: "This file is damaged: what came out doesn't match the check stored in the ZIP.",
  [zipStatus.argument]: "Something went wrong while reading this ZIP. Please try again.",
  [zipStatus.tooBig]: "This would unpack to more than 2 GB at once, so Alloo stopped. Take out fewer files at a time (each file can be up to 2 GB).",
};

export class ZipError extends Error {
  constructor(readonly code: number, message = messages[code] ?? messages[zipStatus.argument]) {
    super(message);
    this.name = "ZipError";
  }
}

export interface ZipEntry {
  index: number;
  /** Cleaned, unique path inside the archive ("/" separated, no "..", no drive letters). */
  name: string;
  size: number;
  compressed: number;
  crc: number;
  method: number;
  modified: Date | null;
  directory: boolean;
  encrypted: boolean;
  unsupported: boolean;
  /** The stored name was changed to be safe to save. */
  renamed: boolean;
  /** Another entry already had this name, so a number was added. */
  duplicate: boolean;
  /** The data overlaps another entry or lies outside the archive. */
  damaged: boolean;
  link: boolean;
  /** The engine's own description of the entry. */
  record: Uint8Array;
}

/** Bytes read from the archive and bytes made, across the files of one task. */
export interface ExtractTally {
  input: number;
  output: number;
}

export type ExtractedItem = { entry: ZipEntry; blob: Blob } | { entry: ZipEntry; error: string };

export interface ZipListing {
  entries: ZipEntry[];
  zip64: boolean;
}

export interface ZipInput {
  /** Path inside the archive, "/" separated. */
  path: string;
  file: Blob;
  lastModified?: number;
}

export type ZipMode = "smaller" | "faster" | "store";

export interface ZipResult {
  blob: Blob;
  /** Total size of the files put in. */
  before: number;
  entries: { name: string; size: number; compressed: number; stored: boolean }[];
}

/** Files that are already compressed: deflating them again wastes time for almost no gain. */
const packedTypes = new Set((
  "jpg jpeg png gif webp avif heic heif jxl zip 7z rar gz tgz bz2 xz zst lz4 lzma cab " +
  "mp4 m4v mov mkv webm avi wmv 3gp mp3 m4a aac ogg oga opus flac wma " +
  "docx xlsx pptx odt ods odp epub apk aab jar ipa xpi woff woff2 br"
).split(" "));

export function isAlreadyCompressed(name: string) {
  const dot = name.lastIndexOf(".");
  return dot > name.lastIndexOf("/") && packedTypes.has(name.slice(dot + 1).toLowerCase());
}

/** MS-DOS date (high 16 bits) and time (low 16 bits) in local time, as ZIP stores them. */
export function dosDateTime(milliseconds: number | undefined) {
  const date = new Date(milliseconds ?? Date.now());
  if (Number.isNaN(date.getTime()) || date.getFullYear() < 1980) return (1 << 21) | (1 << 16);
  if (date.getFullYear() > 2107) return ((127 << 25) | (12 << 21) | (31 << 16) | (23 << 11) | (59 << 5) | 29) >>> 0;
  const day = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  return ((day << 16) | time) >>> 0;
}

function fromDos(date: number, time: number) {
  const year = 1980 + (date >> 9), month = (date >> 5) & 15, day = date & 31;
  if (!month || month > 12 || !day) return null;
  return new Date(year, month - 1, day, time >> 11, (time >> 5) & 63, (time & 31) * 2);
}

async function readBytes(file: Blob, offset: number, length: number) {
  return new Uint8Array(await file.slice(offset, offset + length).arrayBuffer());
}

export async function createArchiveEngine(bytes: ArrayBuffer | ArrayBufferView) {
  const source = ArrayBuffer.isView(bytes)
    ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength).slice()
    : bytes;
  const { instance } = await WebAssembly.instantiate(source);
  const wasm = instance.exports as ArchiveExports;
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const heap = () => new Uint8Array(wasm.memory.buffer);
  const view = () => new DataView(wasm.memory.buffer);

  function alloc(size: number) {
    const pointer = wasm.alloo_alloc(Math.max(size, 8));
    if (!pointer) throw new ZipError(zipStatus.tooMany, "There is not enough memory to work on this ZIP.");
    return pointer;
  }

  /** Runs `use` with temporary engine memory for each size given; frees it afterwards. */
  function withMemory<T>(sizes: number[], use: (...pointers: number[]) => T): T {
    const pointers: number[] = [];
    try {
      for (const size of sizes) pointers.push(alloc(size));
      return use(...pointers);
    } finally {
      for (const pointer of pointers) wasm.alloo_free(pointer);
    }
  }

  function copyIn(pointer: number, data: Uint8Array) {
    heap().set(data, pointer);
  }

  function u64(data: DataView, at: number) {
    return Number(data.getBigUint64(at, true));
  }

  function check(status: number) {
    if (status < 0) throw new ZipError(status);
    return status;
  }

  /** Streams CRC-32 over pieces of up to pieceSize bytes. */
  function crc32(data: Uint8Array, previous = 0) {
    return withMemory([Math.min(data.length, pieceSize)], (pointer) => {
      let crc = previous;
      for (let at = 0; at < data.length; at += pieceSize) {
        const piece = data.subarray(at, at + pieceSize);
        copyIn(pointer, piece);
        crc = wasm.alloo_crc32(pointer, piece.length, crc) >>> 0;
      }
      return crc >>> 0;
    });
  }

  /** Cleans one name the way extraction does. */
  function cleanName(name: string) {
    const raw = encoder.encode(name);
    if (raw.length > 65535) throw new ZipError(zipStatus.argument, "A file name is too long for a ZIP.");
    const capacity = raw.length * 3 + 16;
    return withMemory([raw.length, capacity, 4], (input, out, statusPointer) => {
      copyIn(input, raw);
      const length = wasm.alloo_zip_clean_name(input, raw.length, 1, out, capacity, statusPointer);
      const status = view().getUint32(statusPointer, true);
      return {
        name: decoder.decode(heap().slice(out, out + length)),
        renamed: (status & flag.renamed) !== 0,
        directory: (status & flag.directory) !== 0,
      };
    });
  }

  async function list(file: Blob): Promise<ZipListing> {
    const size = file.size;
    const tail = await readBytes(file, Math.max(0, size - tailSize), Math.min(size, tailSize));
    const info = new Uint8Array(infoSize);
    let status = withMemory([tail.length, infoSize], (tailPointer, infoPointer) => {
      copyIn(tailPointer, tail);
      const result = wasm.alloo_zip_find_end(tailPointer, tail.length, BigInt(size), infoPointer);
      info.set(heap().subarray(infoPointer, infoPointer + infoSize));
      return result;
    });
    if (status === zipStatus.more) {
      const at = u64(new DataView(info.buffer), 24);
      const record = await readBytes(file, at, zip64EndSize);
      status = withMemory([zip64EndSize, infoSize], (recordPointer, infoPointer) => {
        copyIn(recordPointer, record);
        copyIn(infoPointer, info);
        const result = wasm.alloo_zip_read_end64(recordPointer, record.length, BigInt(size), infoPointer);
        info.set(heap().subarray(infoPointer, infoPointer + infoSize));
        return result;
      });
    }
    check(status);
    const details = new DataView(info.buffer);
    const centralOffset = u64(details, 0), centralSize = u64(details, 8), count = u64(details, 16);
    if (centralSize > maxCentral) throw new ZipError(zipStatus.tooMany);
    const central = await readBytes(file, centralOffset, centralSize);
    if (central.length !== centralSize) throw new ZipError(zipStatus.damaged);

    return withMemory([central.length, infoSize], (centralPointer, infoPointer) => {
      copyIn(centralPointer, central);
      copyIn(infoPointer, info);
      // A fresh seed for the name table each time, so names can't be crafted to collide.
      view().setUint32(infoPointer + infoSeed, crypto.getRandomValues(new Uint32Array(1))[0], true);
      const namesSize = wasm.alloo_zip_names_size(centralPointer, central.length, infoPointer);
      if (!namesSize) throw new ZipError(zipStatus.damaged, "This ZIP's list of files is damaged.");
      return withMemory([count * recordSize, namesSize, wasm.alloo_zip_scratch_size(count), 4],
        (records, names, scratch, usedPointer) => {
          const found = check(wasm.alloo_zip_read_central(centralPointer, central.length, infoPointer, records, names,
            namesSize, scratch, usedPointer));
          const used = view().getUint32(usedPointer, true);
          const nameBytes = heap().slice(names, names + used);
          const table = heap().slice(records, records + found * recordSize);
          const data = new DataView(table.buffer);
          const entries: ZipEntry[] = [];
          for (let index = 0; index < found; index++) {
            const at = index * recordSize;
            const status = data.getUint32(at + 44, true);
            const nameAt = data.getUint32(at + 28, true);
            entries.push({
              index,
              name: decoder.decode(nameBytes.subarray(nameAt, nameAt + data.getUint32(at + 32, true))),
              size: u64(data, at + 16),
              compressed: u64(data, at + 8),
              crc: data.getUint32(at + 24, true),
              method: data.getUint16(at + 36, true),
              modified: fromDos(data.getUint16(at + 42, true), data.getUint16(at + 40, true)),
              directory: (status & flag.directory) !== 0,
              encrypted: (status & flag.encrypted) !== 0,
              unsupported: (status & flag.unsupported) !== 0,
              renamed: (status & flag.renamed) !== 0,
              duplicate: (status & flag.duplicate) !== 0,
              damaged: (status & flag.badRange) !== 0,
              link: (status & flag.link) !== 0,
              record: table.slice(at, at + recordSize),
            });
          }
          return { entries, zip64: details.getUint32(40, true) === 1 };
        });
    });
  }

  /** Where the entry's data starts, after checking its local header against the directory. */
  async function findData(file: Blob, entry: ZipEntry) {
    const local = u64(new DataView(entry.record.buffer, entry.record.byteOffset), 0);
    const check = (bytes: Uint8Array) => withMemory([recordSize, Math.max(bytes.length, 1), 8], (record, pointer, value) => {
      copyIn(record, entry.record);
      copyIn(pointer, bytes);
      return { status: wasm.alloo_zip_check_local(pointer, bytes.length, record, value), value: u64(view(), value) };
    });
    let result = check(await readBytes(file, local, 30));
    if (result.status === zipStatus.more) result = check(await readBytes(file, local, result.value));
    if (result.status !== zipStatus.ok) throw new ZipError(result.status < 0 ? result.status : zipStatus.damaged);
    return result.value;
  }
  /**
   * Takes one file out of the archive. Output is checked against the sizes and CRC in the
   * directory; more than `budget` bytes, or a "zip bomb" ratio, stops it with a ZipError.
   * With `tally`, the zip bomb check also counts the files taken out before (in the same task),
   * and the bytes this one read and made are added to it, even when it fails.
   */
  async function extract(file: Blob, entry: ZipEntry, options: {
    budget?: number; signal?: AbortSignal; onProgress?: (bytesRead: number) => void; type?: string; tally?: ExtractTally;
  } = {}): Promise<Blob> {
    if (entry.encrypted) throw new ZipError(zipStatus.encrypted);
    if (entry.unsupported) throw new ZipError(zipStatus.method);
    if (entry.link) throw new ZipError(zipStatus.argument, "This is a link to another file, so Alloo skips it for safety.");
    if (entry.directory) return new Blob([]);
    const start = await findData(file, entry);
    const budget = Math.max(0, Math.min(options.budget ?? defaultBudget, defaultBudget));
    const state = alloc(wasm.alloo_inflate_size());
    const input = alloc(pieceSize);
    const result = alloc(12);
    const parts: BlobPart[] = [];
    const staging = new Uint8Array(Math.min(stagingSize, Math.max(entry.size, 1)));
    let filled = 0, read = 0, made = 0;
    const flush = () => {
      if (filled) parts.push(new Blob([staging.subarray(0, filled)]));
      filled = 0;
    };
    const take = (bytes: Uint8Array) => {
      made += bytes.length;
      let at = 0;
      while (at < bytes.length) {
        if (filled === staging.length) flush();
        const count = Math.min(bytes.length - at, staging.length - filled);
        staging.set(bytes.subarray(at, at + count), filled);
        filled += count;
        at += count;
      }
    };
    try {
      let status = check(wasm.alloo_inflate_init(state, entry.method, BigInt(entry.compressed), BigInt(entry.size), entry.crc, BigInt(budget)));
      if (options.tally) status = check(wasm.alloo_inflate_carry(state, BigInt(options.tally.input), BigInt(options.tally.output)));
      const windowPointer = wasm.alloo_inflate_window(state);
      const feed = (length: number) => {
        let used = 0, idle = 0;
        do {
          status = wasm.alloo_inflate_run(state, input + used, length - used, result);
          const numbers = new Uint32Array(wasm.memory.buffer, result, 3);
          const [consumed, offset, produced] = numbers;
          used += consumed;
          read += consumed;
          if (produced) take(heap().subarray(windowPointer + offset, windowPointer + offset + produced));
          idle = consumed || produced ? 0 : idle + 1;
        } while (status === zipStatus.ok && (used < length || idle === 0) && idle < 2);
      };
      const end = start + entry.compressed;
      let next = file.slice(start, Math.min(end, start + pieceSize)).arrayBuffer();
      for (let offset = start; offset < end && status === zipStatus.ok; offset += pieceSize) {
        const piece = new Uint8Array(await next);
        options.signal?.throwIfAborted();
        const following = offset + pieceSize;
        if (following < end) next = file.slice(following, Math.min(end, following + pieceSize)).arrayBuffer();
        heap().set(piece, input);
        feed(piece.length);
        options.onProgress?.(Math.min(following, end) - start);
        if (piece.length < Math.min(pieceSize, end - offset)) break;
      }
      if (status === zipStatus.ok) feed(0);
      if (status !== zipStatus.done) throw new ZipError(status < 0 ? status : zipStatus.damaged);
      flush();
      return new Blob(parts, { type: options.type ?? "application/octet-stream" });
    } finally {
      if (options.tally) {
        options.tally.input += read;
        options.tally.output += made;
      }
      wasm.alloo_free(result);
      wasm.alloo_free(input);
      wasm.alloo_free(state);
    }
  }

  /**
   * Takes out several files one at a time, handing each to `onFile` and waiting for it before
   * starting the next, so only one file is held at once. The zip bomb check and `budget` cover
   * all of them together: either stops the whole task with a ZipError. Other problems (a
   * damaged or password-protected file) are handed over as that file's error and the rest go on.
   */
  async function extractEach(file: Blob, entries: ZipEntry[], options: {
    budget?: number; signal?: AbortSignal; onProgress?: (bytesRead: number) => void;
    onFile: (item: ExtractedItem) => void | Promise<void>;
  }) {
    const budget = Math.max(0, Math.min(options.budget ?? defaultBudget, defaultBudget));
    const tally: ExtractTally = { input: 0, output: 0 };
    let done = 0;
    for (const entry of entries) {
      options.signal?.throwIfAborted();
      let item: ExtractedItem;
      try {
        const blob = await extract(file, entry, {
          signal: options.signal, tally, budget: Math.max(0, budget - tally.output),
          onProgress: (read) => options.onProgress?.(done + read),
        });
        item = { entry, blob };
      } catch (error) {
        if (options.signal?.aborted) throw error;
        if (error instanceof ZipError && (error.code === zipStatus.bomb || error.code === zipStatus.tooBig)) throw error;
        item = { entry, error: error instanceof Error ? error.message : "This file could not be taken out." };
      }
      done += entry.compressed;
      options.onProgress?.(done);
      await options.onFile(item);
    }
    return { input: tally.input, output: tally.output };
  }

  function header(kind: "local" | "central", name: Uint8Array, method: number, crc: number, compressed: number,
    size: number, time: number, offset = 0) {
    const capacity = name.length + 80;
    return withMemory([capacity, name.length], (out, namePointer) => {
      copyIn(namePointer, name);
      const length = kind === "local"
        ? wasm.alloo_zip_write_local(out, capacity, namePointer, name.length, method, crc, BigInt(compressed), BigInt(size), time)
        : wasm.alloo_zip_write_central(out, capacity, namePointer, name.length, method, crc, BigInt(compressed), BigInt(size), time, BigInt(offset));
      if (!length) throw new ZipError(zipStatus.argument, "A file name could not be written into the ZIP.");
      return heap().slice(out, out + length);
    });
  }

  function endRecords(entries: number, centralOffset: number, centralSize: number) {
    return withMemory([128], (out) => {
      const length = wasm.alloo_zip_write_end(out, 128, BigInt(entries), BigInt(centralOffset), BigInt(centralSize));
      return heap().slice(out, out + length);
    });
  }

  /** Reads a Blob piece by piece, reading the next piece while the current one is worked on. */
  async function eachPiece(file: Blob, signal: AbortSignal | undefined, use: (piece: Uint8Array, last: boolean) => void) {
    let next = file.slice(0, pieceSize).arrayBuffer();
    for (let offset = 0; offset < file.size; offset += pieceSize) {
      const piece = new Uint8Array(await next);
      signal?.throwIfAborted();
      const following = offset + pieceSize;
      if (following < file.size) next = file.slice(following, following + pieceSize).arrayBuffer();
      if (piece.length !== Math.min(pieceSize, file.size - offset)) {
        throw new ZipError(zipStatus.argument, "A file changed or could not be read while making the ZIP.");
      }
      use(piece, following >= file.size);
    }
  }

  /** Packs files into a ZIP. "smaller" = deflate level 9, "faster" = level 1, "store" = no
   * compression. Already-compressed files, and files deflate cannot shrink, are stored. */
  async function zip(inputs: ZipInput[], mode: ZipMode, options: {
    signal?: AbortSignal; onProgress?: (bytesDone: number) => void;
  } = {}): Promise<ZipResult> {
    const parts: BlobPart[] = [];
    const central: Uint8Array<ArrayBuffer>[] = [];
    const entries: ZipResult["entries"] = [];
    const taken = new Set<string>();
    let offset = 0, before = 0, done = 0;
    const state = alloc(Math.max(wasm.alloo_deflate_size(), 8));
    const input = alloc(pieceSize);
    const result = alloc(8);
    try {
      for (const { path, file, lastModified } of inputs) {
        const cleaned = cleanName(path).name;
        const name = uniqueName(cleaned, taken);
        const nameBytes = encoder.encode(name);
        const time = dosDateTime(lastModified ?? (file instanceof File ? file.lastModified : undefined));
        let crc = 0;
        let body: BlobPart[] = [file];
        let compressed = file.size;
        let method = 0;
        const deflate = mode !== "store" && file.size > 0 && !isAlreadyCompressed(name);
        if (deflate) {
          check(wasm.alloo_deflate_init(state, mode === "smaller" ? 9 : 1));
          const output: BlobPart[] = [];
          let outputSize = 0;
          const staging = new Uint8Array(Math.min(stagingSize, file.size + 1024));
          let filled = 0;
          const flush = () => {
            if (filled) output.push(new Blob([staging.subarray(0, filled)]));
            filled = 0;
          };
          const outputPointer = wasm.alloo_deflate_output(state);
          await eachPiece(file, options.signal, (piece, last) => {
            heap().set(piece, input);
            let used = 0, status: number = zipStatus.ok;
            do {
              status = check(wasm.alloo_deflate_run(state, input + used, piece.length - used, last ? 1 : 0, result));
              const [consumed, produced] = new Uint32Array(wasm.memory.buffer, result, 2);
              used += consumed;
              outputSize += produced;
              let at = 0;
              while (at < produced) {
                if (filled === staging.length) flush();
                const count = Math.min(produced - at, staging.length - filled);
                staging.set(heap().subarray(outputPointer + at, outputPointer + at + count), filled);
                filled += count;
                at += count;
              }
            } while (used < piece.length || (last && status === zipStatus.ok));
            done += piece.length;
            options.onProgress?.(done);
          });
          flush();
          crc = wasm.alloo_deflate_crc(state) >>> 0;
          // Deflate can't always shrink a file; then storing it is smaller.
          if (outputSize < file.size) {
            body = output;
            compressed = outputSize;
            method = 8;
          }
        } else {
          await eachPiece(file, options.signal, (piece) => {
            heap().set(piece, input);
            crc = wasm.alloo_crc32(input, piece.length, crc) >>> 0;
            done += piece.length;
            options.onProgress?.(done);
          });
        }
        const local = header("local", nameBytes, method, crc, compressed, file.size, time);
        central.push(header("central", nameBytes, method, crc, compressed, file.size, time, offset));
        parts.push(local, ...body);
        offset += local.length + compressed;
        before += file.size;
        entries.push({ name, size: file.size, compressed, stored: method === 0 });
      }
      const centralSize = central.reduce((total, part) => total + part.length, 0);
      parts.push(...central, endRecords(entries.length, offset, centralSize));
      return { blob: new Blob(parts as BlobPart[], { type: "application/zip" }), before, entries };
    } finally {
      wasm.alloo_free(result);
      wasm.alloo_free(input);
      wasm.alloo_free(state);
    }
  }

  return { crc32, cleanName, list, extract, extractEach, zip };
}

/** Adds " (2)", " (3)" … before the extension until the name is not yet taken (ignoring case). */
export function uniqueName(name: string, taken: Set<string>) {
  let candidate = name;
  const slash = name.lastIndexOf("/");
  const dot = name.lastIndexOf(".");
  const stem = dot > slash + 1 ? name.slice(0, dot) : name;
  const extension = dot > slash + 1 ? name.slice(dot) : "";
  for (let number = 2; taken.has(candidate.toLowerCase()); number++) candidate = `${stem} (${number})${extension}`;
  taken.add(candidate.toLowerCase());
  return candidate;
}

export type ArchiveEngine = Awaited<ReturnType<typeof createArchiveEngine>>;
