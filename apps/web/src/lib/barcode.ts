export type BarcodeKind = "code128" | "ean13" | "upca";
export type Barcode = { ok: true; kind: BarcodeKind; modules: string; text: string };
type BarcodeResult = Barcode | { ok: false; message: string };

// Code 128 symbol widths, alternating bars and spaces in symbol order.
const code128Widths = (
  "212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 " +
  "122231 113222 123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 " +
  "212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 " +
  "113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 " +
  "431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 " +
  "241112 134111 111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 " +
  "131141 114113 114311 411113 411311 113141 114131 311141 411131 211412 211214 211232 2331112"
).split(" ");

function code128Modules(text: string) {
  // For each suffix, find the cost of encoding its next character in B
  // or its next pair in C. Changing sets costs one additional symbol.
  const costs = new Array<{ b: number; c: number }>(text.length + 1);
  costs[text.length] = { b: 0, c: 0 };
  for (let i = text.length - 1; i >= 0; i--) {
    const next = costs[i + 1];
    const b = 1 + Math.min(next.b, next.c + 1);
    let c = Infinity;
    if (/^[0-9]{2}$/.test(text.slice(i, i + 2))) {
      const afterPair = costs[i + 2];
      c = 1 + Math.min(afterPair.c, afterPair.b + 1);
    }
    costs[i] = { b, c };
  }

  let inC = costs[0].c < costs[0].b;
  const symbols = [inC ? 105 : 104];
  for (let i = 0; i < text.length;) {
    const { b, c } = costs[i];
    const useC = inC ? c <= b + 1 : c + 1 < b;
    if (useC !== inC) symbols.push(useC ? 99 : 100);
    inC = useC;
    if (inC) {
      symbols.push(Number(text.slice(i, i + 2)));
      i += 2;
    } else {
      symbols.push(text.charCodeAt(i) - 32);
      i++;
    }
  }
  const check = symbols.reduce((sum, value, i) => sum + value * Math.max(1, i), 0) % 103;
  symbols.push(check, 106);
  return symbols.map((value) => [...code128Widths[value]]
    .map((width, i) => (i % 2 ? "0" : "1").repeat(Number(width))).join("")).join("");
}

const right = ["1110010", "1100110", "1101100", "1000010", "1011100", "1001110", "1010000", "1000100", "1001000", "1110100"];
const left = right.map((pattern) => pattern.replace(/[01]/g, (bit) => bit === "1" ? "0" : "1"));
const even = right.map((pattern) => [...pattern].reverse().join(""));
const parity = ["LLLLLL", "LLGLGG", "LLGGLG", "LLGGGL", "LGLLGG", "LGGLLG", "LGGGLL", "LGLGLG", "LGLGGL", "LGGLGL"];

function eanModules(text: string) {
  const [first, ...digits] = [...text].map(Number);
  const start = digits.slice(0, 6).map((digit, i) => (parity[first][i] === "L" ? left : even)[digit]).join("");
  const end = digits.slice(6).map((digit) => right[digit]).join("");
  return `101${start}01010${end}101`;
}

export function makeBarcode(kind: BarcodeKind, input: string): BarcodeResult {
  if (kind === "code128") {
    if (!input) return { ok: false, message: "Type something to make a barcode." };
    if (input.length > 80) return { ok: false, message: "Code 128 takes up to 80 characters." };
    if (/[^ -~]/.test(input)) {
      return { ok: false, message: "Use English letters, numbers and common symbols." };
    }
    return { ok: true, kind, modules: code128Modules(input), text: input };
  }

  const digits = input.replace(/[\s-]/g, "");
  const length = kind === "ean13" ? 13 : 12;
  if (/[^0-9]/.test(digits)) return { ok: false, message: "Use only digits, spaces and hyphens." };
  if (digits.length !== length && digits.length !== length - 1) {
    return { ok: false, message: `Enter ${length - 1} or ${length} digits.` };
  }

  const body = digits.slice(0, length - 1);
  const total = [...body].reverse().reduce((sum, digit, i) => sum + Number(digit) * (i % 2 ? 1 : 3), 0);
  const check = String((10 - total % 10) % 10);
  if (digits.length === length && !digits.endsWith(check)) {
    return { ok: false, message: `The last digit should be ${check}. Check the number, or leave the last digit out.` };
  }
  const text = body + check;
  // A UPC-A has the same bars as its EAN-13 with an extra leading zero.
  return { ok: true, kind, modules: eanModules(kind === "upca" ? "0" + text : text), text };
}

export function barcodeDrawing(code: Barcode, showText: boolean) {
  const margin = 11;
  const width = code.modules.length + 2 * margin;
  const barTop = 4;
  const barHeight = 64;
  const fontSize = showText ? Math.min(14, Math.floor(code.modules.length / code.text.length)) : 0;
  const baseline = barTop + barHeight + fontSize + 2;
  const height = barTop + barHeight + (showText ? fontSize + 6 : 4);
  let path = "";
  for (const bar of code.modules.matchAll(/1+/g)) {
    const run = bar[0].length;
    path += `M${margin + bar.index} ${barTop}h${run}v${barHeight}h-${run}z`;
  }
  return { width, height, baseline, fontSize, path };
}

export const barcodeFont = "monospace";
/** Pixels per module on screen and in the SVG's natural size. */
export const barcodeScale = 2;

export function barcodeSvg(code: Barcode, showText = true) {
  const { width, height, path, baseline, fontSize } = barcodeDrawing(code, showText);
  const text = showText ? code.text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&apos;") : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width * barcodeScale}" height="${height * barcodeScale}">`
    + `<rect width="${width}" height="${height}" fill="#fff"/><path fill="#000" shape-rendering="crispEdges" d="${path}"/>`
    + (showText ? `<text x="${width / 2}" y="${baseline}" fill="#000" font-family="${barcodeFont}" font-size="${fontSize}" text-anchor="middle" xml:space="preserve">${text}</text>` : "")
    + "</svg>";
}
