interface JpegExports extends WebAssembly.Exports {
  memory: WebAssembly.Memory;
  _initialize(): void;
  alloo_alloc(size: number): number;
  alloo_free(pointer: number): void;
  alloo_jpeg_encode(input: number, width: number, height: number, quality: number,
    progressive: number, output: number, length: number): number;
  alloo_jpeg_decode(input: number, length: number, output: number, width: number, height: number): number;
}

const maxDimension = 16384;
const maxBytes = maxDimension ** 2 * 4;

export async function createJpegEngine(bytes: Uint8Array | ArrayBuffer) {
  let wasm: JpegExports;
  const view = () => new DataView(wasm.memory.buffer);
  const source = bytes instanceof ArrayBuffer ? bytes : Uint8Array.from(bytes);
  const { instance } = await WebAssembly.instantiate(source, {
    wasi_snapshot_preview1: {
      fd_write(_fd: number, vectors: number, count: number, written: number) {
        const memory = view();
        let size = 0;
        for (let i = 0; i < count; i++) size += memory.getUint32(vectors + i * 8 + 4, true);
        memory.setUint32(written, size, true);
        return 0;
      },
      fd_close: () => 0,
      fd_seek: () => 70, // ESPIPE: there is no seekable stream.
      proc_exit: () => { throw new Error("The JPG encoder stopped unexpectedly."); },
    },
  });
  wasm = instance.exports as JpegExports;
  wasm._initialize();

  function allocate(size: number) {
    const pointer = wasm.alloo_alloc(size) >>> 0;
    if (!pointer) throw new Error("This image needs more memory. Try a smaller image.");
    return pointer;
  }

  function withBuffers<T>(input: Uint8Array | Uint8ClampedArray,
    process: (source: number, result: number, takeOutput: (address: number) => number) => T,
  ): T {
    const source = allocate(input.length);
    let result = 0;
    let output = 0;
    try {
      result = allocate(12);
      new Uint8Array(wasm.memory.buffer, source, input.length).set(input);
      return process(source, result, (address) => {
        output = view().getUint32(address, true);
        return output;
      });
    } finally {
      if (output) wasm.alloo_free(output);
      if (result) wasm.alloo_free(result);
      wasm.alloo_free(source);
    }
  }

  return {
    encode(rgba: Uint8Array | Uint8ClampedArray, width: number, height: number,
      quality: number, { progressive = true }: { progressive?: boolean } = {},
    ) {
      if (!Number.isInteger(width) || !Number.isInteger(height) ||
          width < 1 || height < 1 || width > maxDimension || height > maxDimension ||
          rgba.length !== width * height * 4) {
        throw new RangeError("The image dimensions do not match its pixels or exceed the JPG limit.");
      }
      if (!Number.isInteger(quality) || quality < 1 || quality > 100) {
        throw new RangeError("Choose a JPG quality from 1 to 100.");
      }
      return withBuffers(rgba, (source, result, takeOutput) => {
        if (wasm.alloo_jpeg_encode(source, width, height, quality, Number(progressive), result, result + 4)) {
          throw new Error("This image could not be saved as JPG.");
        }
        const output = takeOutput(result);
        const length = view().getUint32(result + 4, true);
        return new Uint8Array(wasm.memory.buffer, output, length).slice();
      });
    },
    decode(jpeg: Uint8Array) {
      if (jpeg.length < 4 || jpeg.length > maxBytes) {
        throw new Error("This JPG is incomplete or too large.");
      }
      return withBuffers(jpeg, (source, result, takeOutput) => {
        if (wasm.alloo_jpeg_decode(source, jpeg.length, result, result + 4, result + 8)) {
          throw new Error("This JPG could not be opened. Try another image.");
        }
        const output = takeOutput(result);
        const memory = view();
        const width = memory.getUint32(result + 4, true);
        const height = memory.getUint32(result + 8, true);
        const data = new Uint8ClampedArray(wasm.memory.buffer, output, width * height * 4).slice();
        return { data, width, height };
      });
    },
    memoryBytes: () => wasm.memory.buffer.byteLength,
  };
}
