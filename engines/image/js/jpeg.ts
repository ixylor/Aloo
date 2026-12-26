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

function imports(memory: () => WebAssembly.Memory): WebAssembly.Imports {
  return {
    wasi_snapshot_preview1: {
      fd_write(_fd: number, vectors: number, count: number, written: number) {
        const view = new DataView(memory().buffer);
        let size = 0;
        for (let i = 0; i < count; i++) size += view.getUint32(vectors + i * 8 + 4, true);
        view.setUint32(written, size, true);
        return 0;
      },
      fd_close: () => 0,
      fd_seek: () => 70, // ESPIPE: there is no seekable stream.
      proc_exit: () => { throw new Error("The JPG engine stopped unexpectedly."); },
    },
  };
}

function start(instance: WebAssembly.Instance) {
  const exports = instance.exports as JpegExports;
  exports._initialize();
  return exports;
}

// Each instance's imports read that instance's own memory.
function memoryOf(instance: () => WebAssembly.Instance | undefined) {
  return () => (instance()!.exports as JpegExports).memory;
}

// Browsers show files that stop right after the image data, so add the end marker.
function withEndMarker(jpeg: Uint8Array) {
  const length = jpeg.length;
  if (jpeg[length - 2] === 0xff && jpeg[length - 1] === 0xd9) return jpeg;
  const complete = new Uint8Array(length + 2);
  complete.set(jpeg);
  complete.set([0xff, 0xd9], length);
  return complete;
}

export async function createJpegEngine(bytes: Uint8Array | ArrayBuffer) {
  // After a trap or exit the instance state is unknown: drop it and start a
  // fresh one from the same compiled module on the next call.
  const module = await WebAssembly.compile(bytes instanceof ArrayBuffer ? bytes : Uint8Array.from(bytes));
  let first: WebAssembly.Instance | undefined;
  first = await WebAssembly.instantiate(module, imports(memoryOf(() => first)));
  let wasm: JpegExports | null = start(first);

  function current() {
    if (!wasm) {
      let next: WebAssembly.Instance | undefined;
      next = new WebAssembly.Instance(module, imports(memoryOf(() => next)));
      wasm = start(next);
    }
    return wasm;
  }

  const view = () => new DataView(current().memory.buffer);

  // Every call into the module goes through here so a trap retires the instance.
  function call<T>(run: (exports: JpegExports) => T): T {
    const exports = current();
    try {
      return run(exports);
    } catch (error) {
      if (wasm === exports) wasm = null;
      throw new Error("The JPG engine stopped unexpectedly. Try again.", { cause: error });
    }
  }

  function allocate(size: number) {
    const pointer = call((exports) => exports.alloo_alloc(size)) >>> 0;
    if (!pointer) throw new Error("This image needs more memory. Try a smaller image.");
    return pointer;
  }

  function release(exports: JpegExports, pointer: number) {
    if (pointer && wasm === exports) call((live) => live.alloo_free(pointer));
  }

  function withBuffers<T>(input: Uint8Array | Uint8ClampedArray,
    process: (source: number, result: number, takeOutput: (address: number) => number) => T,
  ): T {
    const exports = current();
    const source = allocate(input.length);
    let result = 0;
    let output = 0;
    try {
      result = allocate(12);
      new Uint8Array(exports.memory.buffer, source, input.length).set(input);
      return process(source, result, (address) => {
        output = view().getUint32(address, true);
        return output;
      });
    } finally {
      release(exports, output);
      release(exports, result);
      release(exports, source);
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
        if (call((exports) => exports.alloo_jpeg_encode(source, width, height, quality,
          Number(progressive), result, result + 4))) {
          throw new Error("This image could not be saved as JPG.");
        }
        const output = takeOutput(result);
        const length = view().getUint32(result + 4, true);
        return new Uint8Array(current().memory.buffer, output, length).slice();
      });
    },
    decode(jpeg: Uint8Array) {
      if (jpeg.length < 4 || jpeg.length > maxBytes) {
        throw new Error("This JPG is incomplete or too large.");
      }
      const input = withEndMarker(jpeg);
      return withBuffers(input, (source, result, takeOutput) => {
        if (call((exports) => exports.alloo_jpeg_decode(source, input.length, result,
          result + 4, result + 8))) {
          throw new Error("This JPG could not be opened. Try another image.");
        }
        const output = takeOutput(result);
        const memory = view();
        const width = memory.getUint32(result + 4, true);
        const height = memory.getUint32(result + 8, true);
        const data = new Uint8ClampedArray(current().memory.buffer, output, width * height * 4).slice();
        return { data, width, height };
      });
    },
    memoryBytes: () => current().memory.buffer.byteLength,
  };
}
