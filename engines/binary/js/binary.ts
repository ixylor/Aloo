interface BinaryExports extends WebAssembly.Exports {
  memory: WebAssembly.Memory;
  alloo_alloc(size: number): number;
  alloo_free(pointer: number): void;
  alloo_crc32(pointer: number, length: number, previous: number): number;
  alloo_detect(pointer: number, length: number): number;
  alloo_detect_ext(id: number): number;
  alloo_detect_mime(id: number): number;
  alloo_detect_label(id: number): number;
  alloo_compare(a: number, aLength: number, b: number, bLength: number, countPointer: number): bigint;
}

const chunkSize = 8 * 1024 * 1024;
const headerSize = 16;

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

  function detect(input: Uint8Array) {
    const header = input.subarray(0, headerSize);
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

  return { crc32, detect, compare, memoryBytes: () => wasm.memory.buffer.byteLength };
}
