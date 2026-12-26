type ImageType = "png" | "jpeg" | "webp" | "gif" | "bmp";

export function readImageSize(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const length = bytes.length;
  const matches = (offset: number, signature: string) =>
    offset + signature.length <= length &&
    [...signature].every((char, index) => bytes[offset + index] === char.charCodeAt(0));
  const size = (width: number, height: number, type: ImageType) =>
    width > 0 && height > 0 ? { width, height, type } : null;

  if (length >= 29 && matches(0, "\x89PNG\r\n\x1a\n") &&
      view.getUint32(8) === 13 && matches(12, "IHDR")) {
    return size(view.getUint32(16), view.getUint32(20), "png");
  }

  if (matches(0, "\xff\xd8")) {
    let offset = 2;
    while (bytes[offset] === 0xff) {
      while (bytes[offset] === 0xff) offset++;
      const marker = bytes[offset++];
      if (marker === 0x01) continue; // TEM has no length.
      if (!marker || marker === 0xda || marker === 0xd9 || marker === 0xd8 ||
          (marker >= 0xd0 && marker <= 0xd7) || offset + 2 > length) break;
      const segmentLength = view.getUint16(offset);
      if (segmentLength < 2 || segmentLength > length - offset) break;
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        if (segmentLength < 8 || segmentLength !== 8 + 3 * bytes[offset + 7]) break;
        return size(view.getUint16(offset + 5), view.getUint16(offset + 3), "jpeg");
      }
      offset += segmentLength;
    }
    return null;
  }

  if (matches(0, "RIFF") && matches(8, "WEBP")) {
    for (let offset = 12; offset + 8 <= length;) {
      const chunkLength = view.getUint32(offset + 4, true);
      const data = offset + 8;
      if (matches(offset, "VP8X")) {
        if (chunkLength !== 10 || data + 10 > length) return null;
        const le24 = (at: number) => view.getUint16(at, true) + bytes[at + 2] * 65536;
        return size(1 + le24(data + 4), 1 + le24(data + 7), "webp");
      }
      if (matches(offset, "VP8L")) {
        if (chunkLength < 5 || data + 5 > length || bytes[data] !== 0x2f) return null;
        const bits = view.getUint32(data + 1, true);
        return size(1 + (bits & 0x3fff), 1 + ((bits >>> 14) & 0x3fff), "webp");
      }
      if (matches(offset, "VP8 ")) {
        if (chunkLength < 10 || data + 10 > length || (bytes[data] & 1) ||
            !matches(data + 3, "\x9d\x01\x2a")) return null;
        return size(view.getUint16(data + 6, true) & 0x3fff, view.getUint16(data + 8, true) & 0x3fff, "webp");
      }
      offset = data + chunkLength + (chunkLength & 1);
    }
    return null;
  }

  if (length >= 10 && (matches(0, "GIF87a") || matches(0, "GIF89a"))) {
    return size(view.getUint16(6, true), view.getUint16(8, true), "gif");
  }
  if (length >= 18 && matches(0, "BM")) {
    const dibLength = view.getUint32(14, true);
    if (dibLength === 12 && length >= 26) {
      return size(view.getUint16(18, true), view.getUint16(20, true), "bmp");
    }
    if (dibLength >= 16 && dibLength <= length - 14) {
      return size(view.getInt32(18, true), Math.abs(view.getInt32(22, true)), "bmp");
    }
  }
  return null;
}
