/** Small test media made from scratch: WAV tones and uncompressed animated GIFs. */

/** 16-bit PCM WAV with a 440 Hz tone; `level(t)` (0..1) sets the loudness over time. */
export function makeWav(seconds: number,
  { rate = 44100, channels = 2, level = (_t: number): number => 0.5 }: { rate?: number; channels?: number; level?: (t: number) => number } = {}) {
  const frames = Math.round(seconds * rate), data = frames * channels * 2;
  const view = new DataView(new ArrayBuffer(44 + data));
  const text = (at: number, value: string) => [...value].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, "RIFF"); view.setUint32(4, 36 + data, true); text(8, "WAVEfmt ");
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, channels, true);
  view.setUint32(24, rate, true); view.setUint32(28, rate * channels * 2, true);
  view.setUint16(32, channels * 2, true); view.setUint16(34, 16, true);
  text(36, "data"); view.setUint32(40, data, true);
  for (let i = 0; i < frames; i++) {
    const sample = Math.round(Math.sin(i * 2 * Math.PI * 440 / rate) * 32767 * level(i / rate));
    for (let c = 0; c < channels; c++) view.setInt16(44 + (i * channels + c) * 2, sample, true);
  }
  return new Uint8Array(view.buffer);
}

/** The samples of channel 0 of a canonical 44-byte-header 16-bit WAV, as -1..1. */
export function wavSamples(wav: Uint8Array) {
  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  const channels = view.getUint16(22, true), bytes = view.getUint32(40, true);
  const frames = bytes / channels / 2;
  const out = new Float32Array(frames);
  for (let i = 0; i < frames; i++) out[i] = view.getInt16(44 + i * channels * 2, true) / 32768;
  return out;
}

export function rms(samples: Float32Array, from: number, count: number) {
  let sum = 0;
  for (let i = from; i < from + count; i++) sum += samples[i] * samples[i];
  return Math.sqrt(sum / count);
}

/** Animated GIF without compression (7-bit codes, a clear code every 120 pixels), moving stripes. */
export function makeGif(width: number, height: number, frames: number, delayCentiseconds = 10) {
  const out: number[] = [];
  const u16 = (v: number) => out.push(v & 255, v >> 8);
  const ascii = (s: string) => out.push(...[...s].map((c) => c.charCodeAt(0)));
  ascii("GIF89a"); u16(width); u16(height); out.push(0xf6, 0, 0);
  for (let i = 0; i < 128; i++) out.push(i * 2, 255 - i * 2, (i * 37) & 255);
  out.push(0x21, 0xff, 11); ascii("NETSCAPE2.0"); out.push(3, 1, 0, 0, 0);
  for (let f = 0; f < frames; f++) {
    out.push(0x21, 0xf9, 4, 0, delayCentiseconds & 255, delayCentiseconds >> 8, 0, 0);
    out.push(0x2c); u16(0); u16(0); u16(width); u16(height); out.push(0, 7);
    const codes: number[] = [];
    let pixels = 0;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++, pixels++) {
        if (pixels % 120 === 0) codes.push(128);
        codes.push((((x + f * 4) >> 3) + (y >> 3)) & 127);
      }
    }
    codes.push(129);
    for (let i = 0; i < codes.length; i += 255) {
      const block = codes.slice(i, i + 255);
      out.push(block.length, ...block);
    }
    out.push(0);
  }
  out.push(0x3b);
  return new Uint8Array(out);
}
