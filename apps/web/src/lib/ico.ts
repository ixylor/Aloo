interface IconPicture {
  size: number;
  png: Uint8Array;
}

const pngMarker = [0x89, 0x50, 0x4e, 0x47];
const headerSize = 6;
const entrySize = 16;

export function makeIco(pictures: readonly IconPicture[]): Uint8Array<ArrayBuffer> {
  if (!pictures.length || pictures.length > 0xffff) throw new Error("Choose between 1 and 65,535 icon pictures.");
  const dataStart = headerSize + pictures.length * entrySize;
  let length = dataStart;
  for (const { size, png } of pictures) {
    if (!Number.isInteger(size) || size < 1 || size > 256) throw new Error("Icon pictures must be 1 to 256 pixels wide.");
    if (!pngMarker.every((byte, index) => png[index] === byte)) throw new Error("Icon pictures must be PNG files.");
    length += png.byteLength;
    if (length > 0xffffffff) throw new Error("The icon file is too large.");
  }

  const ico = new Uint8Array(length);
  const directory = new DataView(ico.buffer);
  directory.setUint16(2, 1, true);
  directory.setUint16(4, pictures.length, true);
  let offset = dataStart;
  for (const [index, { size, png }] of pictures.entries()) {
    const entry = headerSize + index * entrySize;
    ico[entry] = ico[entry + 1] = size === 256 ? 0 : size;
    directory.setUint16(entry + 4, 1, true);
    directory.setUint16(entry + 6, 32, true);
    directory.setUint32(entry + 8, png.byteLength, true);
    directory.setUint32(entry + 12, offset, true);
    ico.set(png, offset);
    offset += png.byteLength;
  }
  return ico;
}
