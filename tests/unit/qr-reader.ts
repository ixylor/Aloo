// A small QR code reader for tests (versions 1–10). It reads the module matrix the way a
// scanner would after finding the code: format bits, unmasking, codeword order, block
// layout, Reed–Solomon check, then the numeric, alphanumeric and byte segments.

// Per version 1–10, indexed [level][version]; level order L, M, Q, H (from the QR specification).
const eccPerBlock = [
  [0, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18],
  [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26],
  [0, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24],
  [0, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28],
];
const blockCount = [
  [0, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4],
  [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5],
  [0, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8],
  [0, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8],
];
// Format bits store the level as L=01, M=00, Q=11, H=10.
const levelFromFormat = [1, 0, 3, 2];
export const levelNames = ["low", "medium", "quartile", "high"] as const;

const masks: Array<(x: number, y: number) => boolean> = [
  (x, y) => (x + y) % 2 === 0,
  (_, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

function bch(value: number, generator: number, degree: number) {
  let remainder = value << degree;
  for (let bit = 31 - Math.clz32(remainder); bit >= degree; bit--) {
    if (remainder & (1 << bit)) remainder ^= generator << (bit - degree);
  }
  return remainder;
}

// GF(256) with the QR polynomial x^8 + x^4 + x^3 + x^2 + 1.
const exp = new Uint8Array(512);
const log = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++, x = (x << 1) ^ (x & 0x80 ? 0x11d : 0)) {
  exp[i] = exp[i + 255] = x;
  log[x] = i;
}
const multiply = (a: number, b: number) => (a && b ? exp[log[a] + log[b]] : 0);

function syndromesAreZero(block: number[], eccLength: number) {
  for (let root = 0; root < eccLength; root++) {
    let value = 0;
    for (const codeword of block) value = multiply(value, exp[root]) ^ codeword;
    if (value !== 0) return false;
  }
  return true;
}

function alignmentPositions(version: number) {
  if (version === 1) return [];
  const count = Math.floor(version / 7) + 2;
  const step = Math.floor((version * 8 + count * 3 + 5) / (count * 4 - 4)) * 2;
  const result = [6];
  for (let i = 0, position = version * 4 + 10; i < count - 1; i++, position -= step) result.splice(1, 0, position);
  return result;
}

export interface ReadResult { text: string; bytes: Uint8Array; level: (typeof levelNames)[number]; mask: number; version: number }

export function readQr(size: number, modules: Uint8Array): ReadResult {
  const version = (size - 17) / 4;
  if (!Number.isInteger(version) || version < 1 || version > 10) throw new Error(`Unsupported size ${size}.`);
  const dark = (x: number, y: number) => modules[y * size + x] === 1;

  // Finder patterns: a 7×7 ring with a 3×3 centre in three corners.
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const x = cx + dx, y = cy + dy;
      if (x < 0 || y < 0 || x >= size || y >= size) continue;
      const ring = Math.max(Math.abs(dx), Math.abs(dy));
      if (dark(x, y) !== (ring !== 2 && ring !== 4)) throw new Error("Finder pattern is wrong.");
    }
  }

  let format = 0;
  for (let i = 0; i <= 5; i++) format |= Number(dark(8, i)) << i;
  format |= Number(dark(8, 7)) << 6 | Number(dark(8, 8)) << 7 | Number(dark(7, 8)) << 8;
  for (let i = 9; i < 15; i++) format |= Number(dark(14 - i, 8)) << i;
  format ^= 0x5412;
  const formatData = format >> 10;
  if (bch(formatData, 0x537, 10) !== (format & 0x3ff)) throw new Error("Format bits fail their check.");
  const level = levelFromFormat[formatData >> 3];
  const mask = formatData & 7;

  // Mark modules that are not data.
  const reserved = new Uint8Array(size * size);
  const reserve = (x0: number, y0: number, w: number, h: number) => {
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) reserved[y * size + x] = 1;
  };
  reserve(0, 0, 9, 9); reserve(size - 8, 0, 8, 9); reserve(0, size - 8, 9, 8);
  reserve(6, 0, 1, size); reserve(0, 6, size, 1);
  const positions = alignmentPositions(version);
  for (const ay of positions) for (const ax of positions) {
    const last = positions.length - 1;
    if ((ax === 6 && ay === 6) || (ax === 6 && ay === positions[last]) || (ax === positions[last] && ay === 6)) continue;
    reserve(ax - 2, ay - 2, 5, 5);
  }
  if (version >= 7) { reserve(size - 11, 0, 3, 6); reserve(0, size - 11, 6, 3); }

  const bits: number[] = [];
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vertical = 0; vertical < size; vertical++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const y = ((right + 1) & 2) === 0 ? size - 1 - vertical : vertical;
        if (reserved[y * size + x]) continue;
        bits.push(Number(dark(x, y) !== masks[mask](x, y)));
      }
    }
  }

  let raw = (16 * version + 128) * version + 64;
  if (version >= 2) {
    const count = Math.floor(version / 7) + 2;
    raw -= (25 * count - 10) * count - 55;
    if (version >= 7) raw -= 36;
  }
  if (bits.length !== raw) throw new Error(`Read ${bits.length} data modules, expected ${raw}.`);
  const codewords: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) codewords.push(bits.slice(i, i + 8).reduce((a, b) => a * 2 + b, 0));

  const blocks = blockCount[level][version];
  const eccLength = eccPerBlock[level][version];
  const shortBlocks = blocks - (codewords.length % blocks);
  const shortData = Math.floor(codewords.length / blocks) - eccLength;
  const data: number[][] = Array.from({ length: blocks }, () => []);
  const ecc: number[][] = Array.from({ length: blocks }, () => []);
  let k = 0;
  for (let i = 0; i <= shortData; i++) for (let j = 0; j < blocks; j++) if (i < shortData || j >= shortBlocks) data[j].push(codewords[k++]);
  for (let i = 0; i < eccLength; i++) for (let j = 0; j < blocks; j++) ecc[j].push(codewords[k++]);
  for (let j = 0; j < blocks; j++) {
    if (!syndromesAreZero([...data[j], ...ecc[j]], eccLength)) throw new Error(`Block ${j} fails its error check.`);
  }

  const stream = data.flat().flatMap((byte) => [7, 6, 5, 4, 3, 2, 1, 0].map((bit) => (byte >> bit) & 1));
  let position = 0;
  const read = (count: number) => {
    let value = 0;
    for (let i = 0; i < count; i++) value = value * 2 + (stream[position++] ?? 0);
    return value;
  };
  const out: number[] = [];
  let text = "";
  const alphanumeric = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:";
  while (position + 4 <= stream.length) {
    const mode = read(4);
    if (mode === 0) break;
    if (mode === 1) {
      let count = read(version < 10 ? 10 : 12);
      for (; count >= 3; count -= 3) text += String(read(10)).padStart(3, "0");
      if (count === 2) text += String(read(7)).padStart(2, "0");
      if (count === 1) text += String(read(4));
    } else if (mode === 2) {
      let count = read(version < 10 ? 9 : 11);
      for (; count >= 2; count -= 2) { const v = read(11); text += alphanumeric[Math.floor(v / 45)] + alphanumeric[v % 45]; }
      if (count === 1) text += alphanumeric[read(6)];
    } else if (mode === 4) {
      const count = read(version < 10 ? 8 : 16);
      for (let i = 0; i < count; i++) out.push(read(8));
      text += new TextDecoder().decode(new Uint8Array(out.splice(0)));
    } else throw new Error(`Unexpected mode ${mode}.`);
  }
  return { text, bytes: new TextEncoder().encode(text), level: levelNames[level], mask, version };
}
