/**
 * The media engine (engines/media: FFmpeg's libraries, LGPL build, compiled to WebAssembly).
 * Files are read on demand by offset and results are written by offset, so the engine never
 * holds a whole input file and long recordings can be cut without loading them.
 */

interface MediaExports extends WebAssembly.Exports {
  memory: WebAssembly.Memory;
  _initialize(): void;
  alloo_alloc(size: number): number;
  alloo_free(pointer: number): void;
  alloo_media_probe(input: number): number;
  alloo_media_gif(input: number, start: number, end: number, width: number, fps: number,
    colors: number, dither: number): number;
  alloo_media_audio(input: number, start: number, end: number, fadeIn: number, fadeOut: number,
    format: number): number;
  alloo_media_peaks(input: number, count: number, peaks: number): number;
  alloo_media_text(): number;
}

/** Status codes from enum alloo_media_status (alloo_media.h). */
export const mediaStatus = {
  ok: 0, unsupported: -1, damaged: -2, argument: -3, memory: -4, stopped: -5, failed: -6,
  noVideo: -7, noAudio: -8, input: -9,
} as const;

/** enum alloo_media_format. */
export const audioFormats = { copy: 0, wav: 1, flac: 2, aac: 3, opus: 4 } as const;
export type AudioFormat = keyof typeof audioFormats;
export const audioExtensions: Record<Exclude<AudioFormat, "copy">, string> = {
  wav: "wav", flac: "flac", aac: "m4a", opus: "opus",
};
export const audioTypes: Record<string, string> = {
  wav: "audio/wav", flac: "audio/flac", m4a: "audio/mp4", opus: "audio/ogg", ogg: "audio/ogg",
  mp3: "audio/mpeg", aac: "audio/aac", webm: "audio/webm",
};

/** enum alloo_media_dither. */
export const dithers = { none: 0, smooth: 1, pattern: 2 } as const;
export type Dither = keyof typeof dithers;

export const maxGifWidth = 1920;
export const maxPeaks = 65536;

const messages: Record<number, string> = {
  [mediaStatus.unsupported]: "This kind of file can't be opened here. Try MP4, WebM, MOV, MP3, M4A, WAV, OGG or FLAC.",
  [mediaStatus.damaged]: "This file could not be read. It may be damaged or incomplete.",
  [mediaStatus.argument]: "Those settings don't work for this file.",
  [mediaStatus.memory]: "This needs more memory than the browser allows. Try a shorter part or a smaller size.",
  [mediaStatus.stopped]: "Stopped.",
  [mediaStatus.failed]: "The file could not be made.",
  [mediaStatus.noVideo]: "This file has no video.",
  [mediaStatus.noAudio]: "This file has no sound.",
  [mediaStatus.input]: "The file could not be read. It may have been moved or changed.",
};

export class MediaError extends Error {
  /** The engine's own description, for logs and tests (not shown to people). */
  readonly detail: string;
  constructor(readonly status: number, detail = "") {
    super(messages[status] ?? messages[mediaStatus.failed]);
    this.name = "MediaError";
    this.detail = detail;
  }
}

/** Random access to an input file. In a worker, `blobSource` reads a File piece by piece. */
export interface MediaSource {
  readonly size: number;
  read(offset: number, length: number): Uint8Array;
}

export function bytesSource(bytes: Uint8Array): MediaSource {
  return { size: bytes.length, read: (offset, length) => bytes.subarray(offset, offset + length) };
}

/** Reads a Blob synchronously (FileReaderSync exists only in workers). */
export function blobSource(blob: Blob): MediaSource {
  const reader = new FileReaderSync();
  return {
    size: blob.size,
    read: (offset, length) => new Uint8Array(reader.readAsArrayBuffer(blob.slice(offset, offset + length))),
  };
}

/** Collects output written by offset (containers go back to fill in their headers). */
export class OutputParts {
  private parts: { start: number; data: Uint8Array }[] = [];
  size = 0;

  write(offset: number, data: Uint8Array) {
    if (offset > this.size) {
      this.parts.push({ start: this.size, data: new Uint8Array(offset - this.size) });
      this.size = offset;
    }
    let position = offset, from = 0;
    // Overwrite what is already there, newest parts first (patches are usually headers).
    if (position < this.size) {
      for (const part of this.parts) {
        const partEnd = part.start + part.data.length;
        if (partEnd <= position || part.start >= offset + data.length) continue;
        const begin = Math.max(position, part.start);
        const stop = Math.min(offset + data.length, partEnd);
        part.data.set(data.subarray(begin - offset, stop - offset), begin - part.start);
      }
      from = Math.min(data.length, this.size - offset);
      position = offset + from;
    }
    if (from < data.length) {
      this.parts.push({ start: position, data: data.slice(from) });
      this.size = offset + data.length;
    }
  }

  chunks(): Uint8Array<ArrayBuffer>[] {
    return this.parts.map((part) => part.data as Uint8Array<ArrayBuffer>);
  }

  bytes(): Uint8Array {
    const all = new Uint8Array(this.size);
    for (const part of this.parts) all.set(part.data, part.start);
    return all;
  }
}

export interface VideoInfo {
  codec: string; decodable: boolean; width: number; height: number; fps: number; rotation: number; duration: number;
}
export interface AudioInfo {
  codec: string; decodable: boolean; rate: number; channels: number; bits: number; duration: number;
}
export interface MediaInfo {
  container: string;
  duration: number;
  video: VideoInfo | null;
  audio: AudioInfo | null;
  /** Extension of the container the sound can be copied into unchanged, if any. */
  copy: string | null;
}

export interface GifOptions {
  start: number; end: number; width: number; fps: number; colors?: number; dither?: Dither;
}
export interface AudioOptions {
  start: number; end: number; fadeIn?: number; fadeOut?: number; format: AudioFormat;
}
export type Progress = (fraction: number) => void;

export async function createMediaEngine(bytes: Uint8Array | ArrayBuffer) {
  const module = await WebAssembly.compile(bytes instanceof ArrayBuffer ? bytes : Uint8Array.from(bytes));
  let source: MediaSource | null = null;
  let output: OutputParts | null = null;
  let progress: Progress | undefined;
  let instance: WebAssembly.Instance | undefined;
  let wasm: MediaExports | null = null;
  const memory = () => (instance!.exports as MediaExports).memory;

  const unsupported = () => 52; // ENOSYS
  const imports: WebAssembly.Imports = {
    alloo: {
      read(_input: number, offset: number, pointer: number, length: number) {
        if (!source) return -1;
        try {
          const piece = source.read(offset, Math.min(length, Math.max(0, source.size - offset)));
          new Uint8Array(memory().buffer, pointer, piece.length).set(piece);
          return piece.length;
        } catch {
          return -1;
        }
      },
      size: () => (source ? source.size : -1),
      write(offset: number, pointer: number, length: number) {
        if (!output) return -1;
        output.write(offset, new Uint8Array(memory().buffer, pointer, length));
        return 0;
      },
      progress(fraction: number) {
        progress?.(Math.min(1, Math.max(0, fraction)));
        return 0;
      },
    },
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
      path_open: () => 44, // ENOENT
      poll_oneoff: unsupported,
      environ_sizes_get(count: number, size: number) {
        const view = new DataView(memory().buffer);
        view.setUint32(count, 0, true);
        view.setUint32(size, 0, true);
        return 0;
      },
      environ_get: () => 0,
      clock_time_get(_id: number, _precision: bigint, time: number) {
        const now = BigInt(Math.round((performance.timeOrigin + performance.now()) * 1e6));
        new DataView(memory().buffer).setBigUint64(time, now, true);
        return 0;
      },
      proc_exit: () => { throw new Error("The media engine stopped unexpectedly."); },
    },
  };

  function current() {
    if (!wasm) {
      instance = new WebAssembly.Instance(module, imports);
      wasm = instance.exports as MediaExports;
      wasm._initialize();
    }
    return wasm;
  }

  function text(exports: MediaExports) {
    const pointer = exports.alloo_media_text() >>> 0;
    const bytes = new Uint8Array(exports.memory.buffer, pointer);
    const end = bytes.indexOf(0);
    return new TextDecoder().decode(bytes.subarray(0, end < 0 ? 0 : end));
  }

  // Every call goes through here: a trap retires the instance (its state is unknown).
  function call(input: MediaSource, out: OutputParts | null, onProgress: Progress | undefined,
    run: (exports: MediaExports) => number) {
    const exports = current();
    source = input;
    output = out;
    progress = onProgress;
    try {
      const status = run(exports);
      if (status !== mediaStatus.ok) throw new MediaError(status, text(exports));
      return text(exports);
    } catch (error) {
      if (error instanceof MediaError) throw error;
      if (wasm === exports) wasm = null;
      const memoryFull = error instanceof RangeError || /memory/i.test(String(error));
      throw new MediaError(memoryFull ? mediaStatus.memory : mediaStatus.failed, String(error));
    } finally {
      source = null;
      output = null;
      progress = undefined;
    }
  }

  function checkRange(start: number, end: number) {
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) {
      throw new MediaError(mediaStatus.argument, "range");
    }
  }

  return {
    probe(input: MediaSource): MediaInfo {
      return JSON.parse(call(input, null, undefined, (e) => e.alloo_media_probe(1))) as MediaInfo;
    },

    gif(input: MediaSource, options: GifOptions, onProgress?: Progress): OutputParts {
      const { start, end, width, fps, colors = 256, dither = "smooth" } = options;
      checkRange(start, end);
      const out = new OutputParts();
      call(input, out, onProgress, (e) => e.alloo_media_gif(1, start, end, Math.round(width), fps,
        Math.round(colors), dithers[dither]));
      return out;
    },

    audio(input: MediaSource, options: AudioOptions, onProgress?: Progress): OutputParts {
      const { start, end, fadeIn = 0, fadeOut = 0, format } = options;
      checkRange(start, end);
      const out = new OutputParts();
      call(input, out, onProgress, (e) => e.alloo_media_audio(1, start, end, fadeIn, fadeOut, audioFormats[format]));
      return out;
    },

    /** `count` (min, max) pairs over the whole sound, for drawing a waveform. */
    peaks(input: MediaSource, count: number, onProgress?: Progress): Float32Array {
      if (!Number.isInteger(count) || count < 1 || count > maxPeaks) {
        throw new MediaError(mediaStatus.argument, "count");
      }
      const exports = current();
      const pointer = exports.alloo_alloc(count * 8) >>> 0;
      if (!pointer) throw new MediaError(mediaStatus.memory);
      try {
        call(input, null, onProgress, (e) => e.alloo_media_peaks(1, count, pointer));
        return new Float32Array(memory().buffer, pointer, count * 2).slice();
      } finally {
        if (wasm === exports) exports.alloo_free(pointer);
      }
    },

    memoryBytes: () => current().memory.buffer.byteLength,
  };
}

export type MediaEngine = Awaited<ReturnType<typeof createMediaEngine>>;
