export function padJpegToMinBytes<BufferType extends ArrayBufferLike>(
  jpeg: Uint8Array<BufferType>, minBytes: number,
): Uint8Array<BufferType | ArrayBuffer> {
  if (jpeg[0] !== 0xff || jpeg[1] !== 0xd8) throw new Error("Choose a JPG image.");
  if (!Number.isSafeInteger(minBytes) || minBytes < 0) throw new RangeError("Choose a valid minimum file size.");
  if (jpeg.length >= minBytes) return jpeg;

  const padding = Math.max(4, minBytes - jpeg.length);
  const result = new Uint8Array(jpeg.length + padding);
  result.set(jpeg.subarray(0, 2));
  let offset = 2;
  while (offset < 2 + padding) {
    const remaining = 2 + padding - offset;
    // Leave enough space for another marker and length field when splitting.
    const segmentSize = remaining <= 65537 ? remaining : Math.min(65537, remaining - 4);
    const length = segmentSize - 2;
    result.set([0xff, 0xfe, length >>> 8, length & 0xff], offset);
    offset += segmentSize;
  }
  result.set(jpeg.subarray(2), offset);
  return result;
}
