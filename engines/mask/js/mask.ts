interface MaskExports extends WebAssembly.Exports {
  memory: WebAssembly.Memory;
  alloo_alloc(size: number): number;
  alloo_free(pointer: number): void;
  alloo_mask_plain(rgba: number, width: number, height: number, tolerance: number, edge: number,
    mask: number, colours: number): number;
  alloo_mask_guided(rgba: number, width: number, height: number, mask: number, out: number,
    radius: number, eps: number): number;
  alloo_mask_morph(mask: number, width: number, height: number, radius: number): number;
  alloo_mask_islands(mask: number, width: number, height: number, minArea: number, subject: number): number;
  alloo_mask_resize(source: number, sourceWidth: number, sourceHeight: number, out: number,
    width: number, height: number): number;
  alloo_mask_paint(edits: number, width: number, height: number, x0: number, y0: number,
    x1: number, y1: number, radius: number, value: number): number;
  alloo_mask_compose(rgba: number, soft: number, edits: number, width: number, height: number,
    row: number, rows: number, colours: number, count: number, out: number): number;
  alloo_mask_preview(rgba: number, soft: number, edits: number, width: number, height: number,
    colours: number, count: number, previewWidth: number, previewHeight: number,
    x: number, y: number, w: number, h: number, original: number, out: number): number;
}

/** Brush values. Matches ALLOO_EDIT_* in alloo_mask.h. */
export const edit = { none: 0, keep: 1, erase: 2 } as const;
export type EditValue = (typeof edit)[keyof typeof edit];

/** Largest image, in pixels, and largest side. Match alloo_mask.h. */
export const maskMaxPixels = 32_000_000;
export const maskMaxSide = 32768;
export const maskMaxRadius = 64;

export interface PlainOptions {
  /** How far (Lab distance) a colour may be from the background and still be removed. */
  tolerance?: number;
  /** Edge strength (Sobel) that stops the fill. */
  edge?: number;
}

export interface GuidedOptions { radius?: number; eps?: number }

export interface RefineOptions extends GuidedOptions {
  /** Soften the cut along the edges of the photo (guided filter). */
  smooth?: boolean;
  /** Grow (> 0) or shrink (< 0) the subject by this many pixels before smoothing. */
  offset?: number;
  /** Specks and holes smaller than this many pixels are tidied away. */
  minArea?: number;
}

export interface Rect { x: number; y: number; width: number; height: number }
type Pixels = Uint8Array | Uint8ClampedArray;

/** Guided filter radius that suits an image of this size. */
export function defaultRadius(width: number, height: number) {
  return Math.max(2, Math.min(24, Math.round(Math.max(width, height) / 400)));
}

export function defaultMinArea(width: number, height: number) {
  return Math.max(16, Math.round(width * height / 20000));
}

function checkSize(width: number, height: number) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 ||
      width > maskMaxSide || height > maskMaxSide || width * height > maskMaxPixels) {
    throw new RangeError("This image is too large or has no pixels.");
  }
}

export async function createMaskEngine(bytes: ArrayBuffer | ArrayBufferView) {
  const source = ArrayBuffer.isView(bytes)
    ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength).slice()
    : bytes;
  const { instance } = await WebAssembly.instantiate(source);
  const wasm = instance.exports as MaskExports;
  const memory = () => new Uint8Array(wasm.memory.buffer);

  function check(status: number) {
    if (status === -2) throw new Error("There is not enough memory to work on this photo. Try a smaller photo.");
    if (status < 0) throw new RangeError("The photo or the settings could not be used.");
    return status;
  }

  function allocate(size: number) {
    const pointer = wasm.alloo_alloc(size);
    if (!pointer) throw new Error("There is not enough memory to work on this photo. Try a smaller photo.");
    return pointer;
  }

  /** Runs `use` with fresh allocations of the given sizes, freed afterwards. */
  function withMemory<T>(sizes: number[], use: (...pointers: number[]) => T): T {
    const pointers: number[] = [];
    try {
      for (const size of sizes) pointers.push(allocate(Math.max(1, size)));
      return use(...pointers);
    } finally {
      for (const pointer of pointers) wasm.alloo_free(pointer);
    }
  }

  function readColours(pointer: number, count: number) {
    const bytes = memory();
    return Array.from({ length: count }, (_, i) =>
      [bytes[pointer + 3 * i], bytes[pointer + 3 * i + 1], bytes[pointer + 3 * i + 2]] as [number, number, number]);
  }

  function plainMask(rgba: Pixels, width: number, height: number, options: PlainOptions = {}) {
    checkSize(width, height);
    if (rgba.length !== width * height * 4) throw new RangeError("The pixels do not match the size.");
    return withMemory([rgba.length, width * height, 9], (image, mask, colours) => {
      memory().set(rgba, image);
      const found = check(wasm.alloo_mask_plain(image, width, height, options.tolerance ?? 20,
        options.edge ?? 180, mask, colours));
      return { mask: memory().slice(mask, mask + width * height), colours: readColours(colours, found) };
    });
  }

  function guidedFilter(rgba: Pixels, mask: Uint8Array, width: number, height: number, options: GuidedOptions = {}) {
    checkSize(width, height);
    if (rgba.length !== width * height * 4 || mask.length !== width * height) {
      throw new RangeError("The pixels do not match the size.");
    }
    return withMemory([rgba.length, mask.length], (image, alpha) => {
      memory().set(rgba, image);
      memory().set(mask, alpha);
      check(wasm.alloo_mask_guided(image, width, height, alpha, alpha,
        options.radius ?? defaultRadius(width, height), options.eps ?? 2e-3));
      return memory().slice(alpha, alpha + mask.length);
    });
  }

  function onMask<T>(mask: Uint8Array, width: number, height: number, run: (pointer: number) => T) {
    checkSize(width, height);
    if (mask.length !== width * height) throw new RangeError("The mask does not match the size.");
    return withMemory([mask.length], (pointer) => {
      memory().set(mask, pointer);
      const value = run(pointer);
      return { mask: memory().slice(pointer, pointer + mask.length), value };
    });
  }

  /** Grows (radius > 0) or shrinks (radius < 0) the subject. */
  function morph(mask: Uint8Array, width: number, height: number, radius: number) {
    return onMask(mask, width, height, (pointer) => check(wasm.alloo_mask_morph(pointer, width, height, radius))).mask;
  }

  /** Removes subject specks (subject = true) or fills holes (false) smaller than minArea. */
  function removeIslands(mask: Uint8Array, width: number, height: number, minArea: number, subject = true) {
    const { mask: out, value } = onMask(mask, width, height,
      (pointer) => check(wasm.alloo_mask_islands(pointer, width, height, minArea, subject ? 1 : 0)));
    return { mask: out, removed: value };
  }

  function resizeMask(mask: Uint8Array, sourceWidth: number, sourceHeight: number, width: number, height: number) {
    checkSize(sourceWidth, sourceHeight);
    checkSize(width, height);
    if (mask.length !== sourceWidth * sourceHeight) throw new RangeError("The mask does not match the size.");
    return withMemory([mask.length, width * height], (input, out) => {
      memory().set(mask, input);
      check(wasm.alloo_mask_resize(input, sourceWidth, sourceHeight, out, width, height));
      return memory().slice(out, out + width * height);
    });
  }

  /** Keeps one photo in the engine's memory with its masks, for editing without copies.
   * `base` is the first guess (from a plain background or another source), `soft` the tidied
   * and smoothed mask, `edits` the brush strokes on top. Call close() when done. */
  function openSession(rgba: Pixels, width: number, height: number) {
    checkSize(width, height);
    if (rgba.length !== width * height * 4) throw new RangeError("The pixels do not match the size.");
    const pixels = width * height;
    const pointers: number[] = [];
    let closed = false;
    function release() {
      for (const pointer of pointers) wasm.alloo_free(pointer);
      pointers.length = 0;
      closed = true;
    }
    let image = 0, base = 0, soft = 0, edits = 0, colours = 0;
    try {
      for (const size of [pixels * 4, pixels, pixels, pixels, 9]) pointers.push(allocate(size));
      [image, base, soft, edits, colours] = pointers;
    } catch (error) {
      release();
      throw error;
    }
    memory().set(rgba, image);
    memory().fill(255, base, base + pixels);
    memory().fill(255, soft, soft + pixels);
    memory().fill(0, edits, edits + pixels);
    let colourCount = 0;

    function alive() {
      if (closed) throw new Error("This photo was closed. Choose it again.");
    }

    function clampRect(rect: Rect, maxWidth: number, maxHeight: number) {
      const x = Math.max(0, Math.min(maxWidth - 1, Math.floor(rect.x)));
      const y = Math.max(0, Math.min(maxHeight - 1, Math.floor(rect.y)));
      return {
        x, y,
        width: Math.max(1, Math.min(maxWidth - x, Math.ceil(rect.width))),
        height: Math.max(1, Math.min(maxHeight - y, Math.ceil(rect.height))),
      };
    }

    return {
      width, height,
      /** Background colours found by findPlain, as [r, g, b]. */
      get colours() { return closed ? [] : readColours(colours, colourCount); },

      /** First guess from a plain background. Returns how many background colours were found;
       * 0 means none, and the guess keeps everything. */
      findPlain(options: PlainOptions = {}) {
        alive();
        colourCount = check(wasm.alloo_mask_plain(image, width, height, options.tolerance ?? 20,
          options.edge ?? 180, base, colours));
        return colourCount;
      },

      /** First guess from another source, at any resolution (it is resized smoothly). */
      setBase(mask: Uint8Array, maskWidth: number, maskHeight: number) {
        alive();
        checkSize(maskWidth, maskHeight);
        if (mask.length !== maskWidth * maskHeight) throw new RangeError("The mask does not match the size.");
        withMemory([mask.length], (input) => {
          memory().set(mask, input);
          check(wasm.alloo_mask_resize(input, maskWidth, maskHeight, base, width, height));
        });
        colourCount = 0;
      },

      /** Makes the soft mask from the first guess: tidies specks and holes, grows or shrinks,
       * then smooths along the photo's edges. */
      refine(options: RefineOptions = {}) {
        alive();
        memory().copyWithin(soft, base, base + pixels);
        const minArea = options.minArea ?? defaultMinArea(width, height);
        check(wasm.alloo_mask_islands(soft, width, height, minArea, 1));
        check(wasm.alloo_mask_islands(soft, width, height, minArea, 0));
        const offset = Math.max(-maskMaxRadius, Math.min(maskMaxRadius, Math.round(options.offset ?? 0)));
        if (offset) check(wasm.alloo_mask_morph(soft, width, height, offset));
        if (options.smooth ?? true) {
          check(wasm.alloo_mask_guided(image, width, height, soft, soft,
            options.radius ?? defaultRadius(width, height), options.eps ?? 2e-3));
        }
      },

      /** Paints a brush line in full-size pixels. Returns the rectangle it may have changed. */
      paint(x0: number, y0: number, x1: number, y1: number, radius: number, value: EditValue): Rect | null {
        alive();
        check(wasm.alloo_mask_paint(edits, width, height, x0, y0, x1, y1, radius, value));
        const left = Math.floor(Math.min(x0, x1) - radius), top = Math.floor(Math.min(y0, y1) - radius);
        const right = Math.ceil(Math.max(x0, x1) + radius), bottom = Math.ceil(Math.max(y0, y1) + radius);
        if (right < 0 || bottom < 0 || left >= width || top >= height) return null;
        return clampRect({ x: left, y: top, width: right - left + 1, height: bottom - top + 1 }, width, height);
      },

      /** A copy of the brush strokes inside a rectangle (for undo). */
      readEdits(rect: Rect) {
        alive();
        const { x, y, width: w, height: h } = clampRect(rect, width, height);
        const out = new Uint8Array(w * h);
        const bytes = memory();
        for (let row = 0; row < h; row++) {
          const start = edits + (y + row) * width + x;
          out.set(bytes.subarray(start, start + w), row * w);
        }
        return out;
      },

      writeEdits(rect: Rect, data: Uint8Array) {
        alive();
        const { x, y, width: w, height: h } = clampRect(rect, width, height);
        if (w !== rect.width || h !== rect.height || data.length !== w * h) throw new RangeError("The edits do not fit.");
        const bytes = memory();
        for (let row = 0; row < h; row++) bytes.set(data.subarray(row * w, row * w + w), edits + (y + row) * width + x);
      },

      clearEdits() {
        alive();
        memory().fill(0, edits, edits + pixels);
      },

      /** Share of the photo that is kept (alpha of at least one half). */
      coverage() {
        alive();
        const bytes = memory();
        let kept = 0;
        for (let i = 0; i < pixels; i++) {
          const value = bytes[edits + i];
          if (value === edit.keep || (value !== edit.erase && bytes[soft + i] >= 128)) kept++;
        }
        return kept / pixels;
      },

      /** Rows of the finished cut-out, RGBA with straight alpha. */
      compose(row: number, rows: number) {
        alive();
        return withMemory([rows * width * 4], (out) => {
          check(wasm.alloo_mask_compose(image, soft, edits, width, height, row, rows, colours, colourCount, out));
          return new Uint8ClampedArray(memory().slice(out, out + rows * width * 4).buffer);
        });
      },

      /** A small copy for the screen (only `rect` of it when given). */
      preview(previewWidth: number, previewHeight: number, rect?: Rect, original = false) {
        alive();
        const area = rect ? clampRect(rect, previewWidth, previewHeight)
          : { x: 0, y: 0, width: previewWidth, height: previewHeight };
        const size = area.width * area.height * 4;
        return withMemory([size], (out) => {
          check(wasm.alloo_mask_preview(image, soft, edits, width, height, colours, colourCount,
            previewWidth, previewHeight, area.x, area.y, area.width, area.height, original ? 1 : 0, out));
          return { rect: area, pixels: new Uint8ClampedArray(memory().slice(out, out + size).buffer) };
        });
      },

      close() {
        if (!closed) release();
      },
    };
  }

  return {
    plainMask, guidedFilter, morph, removeIslands, resizeMask, openSession,
    memoryBytes: () => wasm.memory.buffer.byteLength,
  };
}

export type MaskEngine = Awaited<ReturnType<typeof createMaskEngine>>;
export type MaskSession = ReturnType<MaskEngine["openSession"]>;
