function jfifEnd(jpeg: Uint8Array) {
  if (jpeg.length < 20 || jpeg[2] !== 0xff || jpeg[3] !== 0xe0 ||
      jpeg[6] !== 0x4a || jpeg[7] !== 0x46 || jpeg[8] !== 0x49 ||
      jpeg[9] !== 0x46 || jpeg[10] !== 0) return 0;
  const end = 4 + ((jpeg[4] << 8) | jpeg[5]);
  return end >= 20 && end <= jpeg.length ? end : 0;
}

export function setJpegDpi(jpeg: Uint8Array, dpi: number) {
  if (jpeg[0] !== 0xff || jpeg[1] !== 0xd8) throw new Error("Choose a JPG image.");
  if (!Number.isInteger(dpi) || dpi < 1 || dpi > 65_535) throw new RangeError("Choose a valid DPI.");
  const end = jfifEnd(jpeg);
  const result = new Uint8Array(jpeg.length + (end ? 0 : 18));
  if (end) {
    result.set(jpeg);
  } else {
    result.set([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1]);
    result.set(jpeg.subarray(2), 20);
  }
  result.set([1, dpi >>> 8, dpi & 0xff, dpi >>> 8, dpi & 0xff], 13);
  return result;
}

export function padJpegToMinBytes<BufferType extends ArrayBufferLike>(
  jpeg: Uint8Array<BufferType>, minBytes: number,
): Uint8Array<BufferType | ArrayBuffer> {
  if (jpeg[0] !== 0xff || jpeg[1] !== 0xd8) throw new Error("Choose a JPG image.");
  if (!Number.isSafeInteger(minBytes) || minBytes < 0) throw new RangeError("Choose a valid minimum file size.");
  if (jpeg.length >= minBytes) return jpeg;

  const padding = Math.max(4, minBytes - jpeg.length);
  const result = new Uint8Array(jpeg.length + padding);
  const start = jfifEnd(jpeg) || 2;
  result.set(jpeg.subarray(0, start));
  let offset = start;
  while (offset < start + padding) {
    const remaining = start + padding - offset;
    // Leave enough space for another marker and length field when splitting.
    const segmentSize = remaining <= 65537 ? remaining : Math.min(65537, remaining - 4);
    const length = segmentSize - 2;
    result.set([0xff, 0xfe, length >>> 8, length & 0xff], offset);
    offset += segmentSize;
  }
  result.set(jpeg.subarray(start), offset);
  return result;
}
