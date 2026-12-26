interface QrExports extends WebAssembly.Exports {
  memory: WebAssembly.Memory;
  alloo_qr_input(): number;
  alloo_qr_matrix(): number;
  alloo_qr_encode(length: number, ecc: number): number;
}

/** Error correction levels: how much of the code can be damaged and still scan. */
export const eccLevels = ["low", "medium", "quartile", "high"] as const;
export type Ecc = (typeof eccLevels)[number];

/** Most bytes a QR code can hold (version 40 with low error correction). Matches ALLOO_QR_INPUT_MAX. */
export const qrInputMax = 2953;

export interface QrCode {
  /** Width and height in modules (21 to 177), without the quiet zone. */
  size: number;
  /** One byte per module, row by row: 1 = dark, 0 = light. */
  modules: Uint8Array;
}

export async function createQrEngine(bytes: ArrayBuffer | ArrayBufferView) {
  const source = ArrayBuffer.isView(bytes)
    ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength).slice()
    : bytes;
  const { instance } = await WebAssembly.instantiate(source);
  const wasm = instance.exports as QrExports;
  const encoder = new TextEncoder();

  /** Returns the module matrix, or null when the text is too long for any QR code at this level. */
  function encode(text: string, ecc: Ecc = "medium"): QrCode | null {
    const level = eccLevels.indexOf(ecc);
    if (level < 0) throw new RangeError("Unknown error correction level.");
    const data = encoder.encode(text);
    if (data.length > qrInputMax) return null;
    new Uint8Array(wasm.memory.buffer, wasm.alloo_qr_input(), data.length).set(data);
    const size = wasm.alloo_qr_encode(data.length, level);
    if (!size) return null;
    return { size, modules: new Uint8Array(wasm.memory.buffer, wasm.alloo_qr_matrix(), size * size).slice() };
  }

  return { encode };
}

export type QrEngine = Awaited<ReturnType<typeof createQrEngine>>;
