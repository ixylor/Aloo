interface BinaryExports extends WebAssembly.Exports {
  memory: WebAssembly.Memory;
  alloo_alloc(size: number): number;
  alloo_free(pointer: number): void;
  alloo_crc32(pointer: number, length: number, previous: number): number;
  alloo_sha256_size(): number;
  alloo_sha256_init(state: number): void;
  alloo_sha256_update(state: number, pointer: number, length: number): void;
  alloo_sha256_final(state: number, digest: number): void;
  alloo_sha512_size(): number;
  alloo_sha512_init(state: number): void;
  alloo_sha512_update(state: number, pointer: number, length: number): void;
  alloo_sha512_final(state: number, digest: number): void;
  alloo_detect(pointer: number, length: number): number;
  alloo_detect_ext(id: number): number;
  alloo_detect_mime(id: number): number;
  alloo_detect_label(id: number): number;
  alloo_compare(a: number, aLength: number, b: number, bLength: number, countPointer: number): bigint;
  alloo_photo_details(pointer: number, length: number, detailsPointer: number, clean: number): number;
  alloo_photo_report(pointer: number, length: number, detailsPointer: number, clean: number): number;
}

/** Bits reported by photoDetails(). Matches enum alloo_photo_detail in alloo_binary.h. */
export const photoDetail = {
  exif: 1 << 0, gps: 1 << 1, model: 1 << 2, date: 1 << 3, xmp: 1 << 4,
  iptc: 1 << 5, text: 1 << 6, time: 1 << 7, trailing: 1 << 8, c2pa: 1 << 9, other: 1 << 10,
} as const;

/** Hashes the binary engine computes while streaming. */
export type StreamHash = "crc32" | "sha256" | "sha512";

const chunkSize = 8 * 1024 * 1024;
const digestBytes = { sha256: 32, sha512: 64 } as const;

function toHex(bytes: Uint8Array) {
  let text = "";
  for (const byte of bytes) text += byte.toString(16).padStart(2, "0");
  return text;
}
/** detect() looks at most at this many bytes from the start (ZIP entry names, disc images). */
export const detectBytes = 64 * 1024;

export async function createBinaryEngine(bytes: ArrayBuffer | ArrayBufferView) {
  const source = ArrayBuffer.isView(bytes)
    ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength).slice()
    : bytes;
  const { instance } = await WebAssembly.instantiate(source);
  const wasm = instance.exports as BinaryExports;
  const decoder = new TextDecoder();

  function withAllocation<T>(size: number, use: (pointer: number, memory: Uint8Array<ArrayBuffer>) => T): T {
    const pointer = wasm.alloo_alloc(size);
    if (!pointer) throw new Error("There is not enough memory to process this file.");
    try {
      return use(pointer, new Uint8Array(wasm.memory.buffer));
    } finally {
      wasm.alloo_free(pointer);
    }
  }

  function crc32(input: Uint8Array): number {
    if (!input.length) return 0;
    return withAllocation(Math.min(chunkSize, input.length), (pointer, memory) => {
      let crc = 0;
      for (let offset = 0; offset < input.length; offset += chunkSize) {
        const chunk = input.subarray(offset, offset + chunkSize);
        memory.set(chunk, pointer);
        crc = wasm.alloo_crc32(pointer, chunk.length, crc);
      }
      return crc >>> 0;
    });
  }

  /** Hashes a file piece by piece: call update() with each piece in order, then digest().
   * The hash states and one copy buffer are allocated once; call dispose() when done. */
  const sha = {
    sha256: { size: wasm.alloo_sha256_size(), init: wasm.alloo_sha256_init, update: wasm.alloo_sha256_update, final: wasm.alloo_sha256_final },
    sha512: { size: wasm.alloo_sha512_size(), init: wasm.alloo_sha512_init, update: wasm.alloo_sha512_update, final: wasm.alloo_sha512_final },
  };

  function createHasher(algorithms: readonly StreamHash[]) {
    const wanted = new Set(algorithms);
    const states: Partial<Record<"sha256" | "sha512", number>> = {};
    let buffer = 0;
    let capacity = 0;
    let crc = 0;
    let disposed = false;

    function release() {
      for (const state of Object.values(states)) wasm.alloo_free(state);
      if (buffer) wasm.alloo_free(buffer);
      buffer = 0;
      disposed = true;
    }

    try {
      for (const name of ["sha256", "sha512"] as const) {
        if (!wanted.has(name)) continue;
        const state = wasm.alloo_alloc(sha[name].size + digestBytes[name]);
        if (!state) throw new Error("There is not enough memory to check this file.");
        states[name] = state;
        sha[name].init(state);
      }
    } catch (error) {
      release();
      throw error;
    }

    const entries = Object.entries(states) as ["sha256" | "sha512", number][];

    function update(input: Uint8Array) {
      if (disposed) throw new Error("This hasher was already closed.");
      for (let offset = 0; offset < input.length; offset += chunkSize) {
        const piece = input.subarray(offset, offset + chunkSize);
        if (piece.length > capacity) {
          if (buffer) wasm.alloo_free(buffer);
          capacity = 0;
          buffer = wasm.alloo_alloc(piece.length);
          if (!buffer) throw new Error("There is not enough memory to check this file.");
          capacity = piece.length;
        }
        new Uint8Array(wasm.memory.buffer).set(piece, buffer);
        if (wanted.has("crc32")) crc = wasm.alloo_crc32(buffer, piece.length, crc);
        for (const [name, state] of entries) sha[name].update(state, buffer, piece.length);
      }
    }

    /** Returns lowercase hex for each hash and starts again from an empty input. */
    function digest() {
      if (disposed) throw new Error("This hasher was already closed.");
      const result: Partial<Record<StreamHash, string>> = {};
      if (wanted.has("crc32")) result.crc32 = (crc >>> 0).toString(16).padStart(8, "0");
      crc = 0;
      for (const [name, state] of entries) {
        const out = state + sha[name].size;
        sha[name].final(state, out);
        result[name] = toHex(new Uint8Array(wasm.memory.buffer, out, digestBytes[name]));
      }
      return result;
    }

    return { update, digest, dispose: () => { if (!disposed) release(); } };
  }

  function hashOnce(name: StreamHash, input: Uint8Array) {
    const hasher = createHasher([name]);
    try {
      hasher.update(input);
      return hasher.digest()[name]!;
    } finally {
      hasher.dispose();
    }
  }

  function detect(input: Uint8Array) {
    const header = input.subarray(0, detectBytes);
    if (!header.length) return null;
    return withAllocation(header.length, (pointer, memory) => {
      memory.set(header, pointer);
      const id = wasm.alloo_detect(pointer, header.length);
      if (id < 0) return null;

      function readString(address: number) {
        return decoder.decode(memory.subarray(address, memory.indexOf(0, address)));
      }

      return {
        ext: readString(wasm.alloo_detect_ext(id)),
        mime: readString(wasm.alloo_detect_mime(id)),
        label: readString(wasm.alloo_detect_label(id)),
      };
    });
  }

  function compare(a: Uint8Array, b: Uint8Array) {
    const shared = Math.min(a.length, b.length);
    let diffCount = Math.abs(a.length - b.length);
    let firstDiff = diffCount ? shared : -1;
    const capacity = Math.min(shared, chunkSize);
    if (capacity) {
      withAllocation(8 + capacity * 2, (pointer, memory) => {
        const left = pointer + 8;
        const right = left + capacity;
        const view = new DataView(memory.buffer);
        let sharedDiff = -1;
        for (let offset = 0; offset < shared; offset += chunkSize) {
          const end = Math.min(offset + chunkSize, shared);
          const length = end - offset;
          memory.set(a.subarray(offset, end), left);
          memory.set(b.subarray(offset, end), right);
          const first = Number(wasm.alloo_compare(left, length, right, length, pointer));
          if (sharedDiff === -1 && first !== -1) sharedDiff = offset + first;
          diffCount += Number(view.getBigUint64(pointer, true));
        }
        if (sharedDiff !== -1) firstDiff = sharedDiff;
      });
    }
    return { equal: diffCount === 0, firstDiff, diffCount };
  }

  /** Lists the details in a JPG, PNG or WebP; with clean, also returns the photo without them.
   * An Exif block that only says which way up the photo is (and is kept) is not listed. */
  function photoDetails(input: Uint8Array, clean = false) {
    if (input.length < 12) return null;
    return withAllocation(8 + input.length, (pointer, memory) => {
      const data = pointer + 8;
      memory.set(input, data);
      const length = wasm.alloo_photo_report(data, input.length, pointer, clean ? 1 : 0) >>> 0;
      if (!length) return null;
      const details = new DataView(memory.buffer).getUint32(pointer, true);
      return { details, bytes: clean ? memory.slice(data, data + length) : undefined };
    });
  }

  return {
    crc32, detect, compare, createHasher,
    sha256: (input: Uint8Array) => hashOnce("sha256", input),
    sha512: (input: Uint8Array) => hashOnce("sha512", input),
    photoDetails, memoryBytes: () => wasm.memory.buffer.byteLength,
  };
}
