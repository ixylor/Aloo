/**
 * Kruti Dev 010 ↔ Unicode Hindi. Kruti Dev is an old font that draws Hindi letters in place of
 * English keys (the Remington typewriter layout), so "Hkkjr" typed in it shows भारत. Only Kruti
 * Dev 010 and fonts with the same key layout are covered, not Chanakya or other old fonts.
 *
 * Kruti Dev text is in the order the shapes are drawn: the short i sign (ि, typed "f") comes
 * before its letter, and the r above a letter (reph, र्, typed "Z") comes after its letter and
 * vowel signs. Unicode keeps them in the order they are spoken, so both are moved.
 */

/** Stand-ins while converting: the short i sign and the reph, before they are moved. */
const shortI = "\uE000";
const reph = "\uE001";
/** The r written below a letter (्र), and a virama that ends a letter (not one that joins it to the next). */
const raBelow = "\uE004";
const endVirama = "\uE002";
/** Kruti Dev "%": the visarga ः after Hindi letters, otherwise a colon. */
const colonOrVisarga = "\uE003";

const virama = "\u094D";
const nukta = "\u093C";

const isConsonant = (char: string | undefined) => !!char && ((char >= "\u0915" && char <= "\u0939") || (char >= "\u0958" && char <= "\u095F"));
/** Vowel signs and the marks written after a letter (ा to ौ, ृ, ॅ, ॉ, ं, ँ, ः and nukta). */
const isSign = (char: string | undefined) => !!char && ((char >= "\u093E" && char <= "\u094C") || char === "\u0901" || char === "\u0902" || char === "\u0903" || char === nukta || char === "\u0962" || char === "\u0963");
const isVowelSign = (char: string | undefined) => !!char && char >= "\u093E" && char <= "\u094C";

/** Kruti Dev keys → Unicode, longest first wins. Pairs are [Kruti Dev, Unicode]. */
const kruti: [string, string][] = [
  // Vowels.
  ["vks", "ओ"], ["vkS", "औ"], ["vkW", "ऑ"], ["vk", "आ"], ["v‚", "ऑ"], ["v", "अ"],
  ["b±", "ईं"], ["bZ", "ई"], ["Ã", "ई"], ["b", "इ"], ["m", "उ"], ["Å", "ऊ"], [",s", "ऐ"], [",", "ए"], ["_", "ऋ"],
  // Letters joined into one shape.
  ["{k", "क्ष"], ["{", "क्ष्"], ["=", "त्र"], ["«", "त्र्"], ["K", "ज्ञ"], ["J", "श्र"], ["Ø", "क्र"], ["Ý", "फ्र"],
  ["æ", "द्र"], ["ç", "प्र"], ["Á", "प्र"], ["|", "द्य"], ["}", "द्व"], [")", "द्ध"], ["í", "द्द"], ["Ì", "द्द"],
  ["ô", "क्क"], ["ä", "क्त"], ["Ùk", "त्त"], ["Ù", "त्त्"], ["é", "न्न"], ["™", "न्न्"], ["ê", "ट्ट"], ["Í", "ट्ट"],
  ["ë", "ट्ठ"], ["Î", "ट्ठ"], ["ì", "ड्ड"], ["Ï", "ड्ड"], ["ï", "ड्ढ"], ["Ô", "ड्ढ"], ["à", "ह्न"], ["á", "ह्य"],
  ["â", "हृ"], ["ã", "ह्म"], ["ºz", "ह्र"], ["—", "कृ"], ["Ñ", "कृ"], ["–", "दृ"], ["#", "रु"], [":", "रू"],
  ["Vª", "ट्र"], ["Mª", "ड्र"], ["<ªª", "ढ्र"], ["<ª", "ढ्र"], ["Nª", "छ्र"],
  ["Nî", "छ्य"], ["Vî", "ट्य"], ["Bî", "ठ्य"], ["Mî", "ड्य"], ["<î", "ढ्य"],
  // Letters with a dot below written before the upright stroke.
  ["[+k", "ख़"], ["[+", "ख़्"], ["T+", "ज़्"], ["¶+", "फ़्"],
  // Full letters, and half letters (without their upright stroke).
  ["d", "क"], ["Dk", "क"], ["D", "क्"], ["[k", "ख"], ["[", "ख्"], ["x", "ग"], ["Xk", "ग"], ["X", "ग्"],
  ["?k", "घ"], ["Ä", "घ"], ["?", "घ्"], ["³", "ङ"], ["p", "च"], ["Pk", "च"], ["P", "च्"], ["N", "छ"],
  ["t", "ज"], ["Tk", "ज"], ["T", "ज्"], [">", "झ"], ["÷k", "झ"], ["÷", "झ्"], ["Ö", "झ्"], ["¥", "ञ"],
  ["V", "ट"], ["B", "ठ"], ["M", "ड"], ["<", "ढ"], [".k", "ण"], [".", "ण्"], ["r", "त"], ["Rk", "त"], ["R", "त्"],
  ["Fk", "थ"], ["F", "थ्"], ["n", "द"], ["/k", "ध"], ["èk", "ध"], ["è", "ध"], ["/", "ध्"], ["Ë", "ध्"],
  ["u", "न"], ["Uk", "न"], ["U", "न्"], ["i", "प"], ["Ik", "प"], ["I", "प्"], ["Q", "फ"], ["¶k", "फ"], ["¶", "फ्"],
  ["c", "ब"], ["Ck", "ब"], ["C", "ब्"], ["Hk", "भ"], ["Ò", "भ"], ["H", "भ्"], ["e", "म"], ["Ek", "म"], ["E", "म्"],
  [";", "य"], ["¸k", "य"], ["¸", "य्"], ["j", "र"], ["y", "ल"], ["Yk", "ल"], ["Y", "ल्"], ["G", "ळ"],
  ["o", "व"], ["Ok", "व"], ["O", "व्"], ["'k", "श"], ["Ük", "श"], ["'", "श्"], ["Ü", "श्"], ["\"k", "ष"], ["\"", "ष्"],
  ["l", "स"], ["Lk", "स"], ["L", "स्"], ["g", "ह"], ["º", "ह्"],
  // Vowel signs and marks.
  ["ks", "ो"], ["kS", "ौ"], ["kW", "ॉ"], ["k", "ा"], ["h", "ी"], ["È", "ीं"], ["Ê", "ी" + reph], ["q", "ु"], ["w", "ू"],
  ["`", "ृ"], ["s", "े"], ["S", "ै"], ["®", "ैं"], ["‚", "ॉ"], ["W", "ॅ"], ["a", "ं"], ["¡", "ँ"], ["%", colonOrVisarga],
  ["~j", virama + "र"], ["~", virama], ["+", nukta], ["z", virama + "र"], ["ª", virama + "र"], ["Ó", virama + "य"], ["î", virama + "य"],
  ["f", shortI], ["Z", reph], ["±", reph + "ं"], ["Æ", "र्" + shortI], ["Ç", shortI + "ं"], ["¯", shortI + "ं"], ["É", "र्" + shortI + "ं"],
  // Numbers and punctuation.
  ["å", "०"], ["ƒ", "१"], ["„", "२"], ["…", "३"], ["†", "४"], ["‡", "५"], ["ˆ", "६"], ["‰", "७"], ["Š", "८"], ["‹", "९"],
  ["A", "।"], ["ñ", "॰"], ["Œ", "॰"], ["•", "ऽ"], ["·", "ऽ"], ["∙", "ऽ"],
  ["-", "."], ["&", "-"], ["]", ","], ["@", "/"], ["\\", "?"], ["(", ";"], ["¼", "("], ["½", ")"], ["¿", "{"], ["À", "}"],
  ["¾", "="], ["^", "‘"], ["*", "’"], ["Þ", "“"], ["ß", "”"],
];

/** Unicode → Kruti Dev keys, longest first wins. */
const unicode: [string, string][] = [
  ["अ", "v"], ["आ", "vk"], ["इ", "b"], ["ई", "bZ"], ["उ", "m"], ["ऊ", "Å"], ["ऋ", "_"], ["ए", ","], ["ऐ", ",s"],
  ["ओ", "vks"], ["औ", "vkS"], ["ऑ", "vkW"],
  ["क्ष्", "{"], ["क्ष", "{k"], ["त्र्", "«"], ["त्र", "="], ["ज्ञ", "K"], ["श्र", "J"], ["क्र", "Ø"], ["फ्र", "Ý"],
  ["द्र", "æ"], ["प्र", "iz"], ["द्य", "|"], ["द्व", "}"], ["द्ध", ")"], ["द्द", "í"], ["क्क", "ô"], ["क्त", "ä"],
  ["त्त्", "Ù"], ["त्त", "Ùk"], ["न्न्", "™"], ["न्न", "é"], ["ट्ट", "ê"], ["ट्ठ", "ë"], ["ड्ड", "ì"], ["ड्ढ", "ï"],
  ["ह्न", "à"], ["ह्य", "á"], ["ह्म", "ã"], ["हृ", "â"], ["दृ", "–"], ["रु", "#"], ["रू", ":"], ["ह्र", "ºz"],
  ["ट्र", "Vª"], ["ड्र", "Mª"], ["ढ्र", "<ª"], ["छ्र", "Nª"], ["छ्य", "Nî"], ["ट्य", "Vî"], ["ठ्य", "Bî"], ["ड्य", "Mî"], ["ढ्य", "<î"],
  ["क़्", "D+"], ["ख़्", "[+"], ["ख़", "[+k"], ["ग़्", "X+"], ["ज़्", "T+"], ["फ़्", "¶+"],
  ["क्", "D"], ["ख्", "["], ["ग्", "X"], ["घ्", "?"], ["च्", "P"], ["ज्", "T"], ["झ्", "÷"], ["ण्", "."], ["त्", "R"],
  ["थ्", "F"], ["ध्", "/"], ["न्", "U"], ["प्", "I"], ["फ्", "¶"], ["ब्", "C"], ["भ्", "H"], ["म्", "E"], ["य्", "¸"],
  ["ल्", "Y"], ["व्", "O"], ["श्", "'"], ["ष्", "\""], ["स्", "L"], ["ह्", "º"],
  ["क", "d"], ["ख", "[k"], ["ग", "x"], ["घ", "?k"], ["ङ", "³"], ["च", "p"], ["छ", "N"], ["ज", "t"], ["झ", ">"], ["ञ", "¥"],
  ["ट", "V"], ["ठ", "B"], ["ड", "M"], ["ढ", "<"], ["ण", ".k"], ["त", "r"], ["थ", "Fk"], ["द", "n"], ["ध", "/k"], ["न", "u"],
  ["प", "i"], ["फ", "Q"], ["ब", "c"], ["भ", "Hk"], ["म", "e"], ["य", ";"], ["र", "j"], ["ल", "y"], ["ळ", "G"], ["व", "o"],
  ["श", "'k"], ["ष", "\"k"], ["स", "l"], ["ह", "g"],
  ["ा", "k"], ["ी", "h"], ["ु", "q"], ["ू", "w"], ["ृ", "`"], ["े", "s"], ["ै", "S"], ["ो", "ks"], ["ौ", "kS"], ["ॉ", "kW"],
  ["ॅ", "W"], ["ं", "a"], ["ँ", "¡"], ["ः", "%"], [nukta, "+"], [virama, "~"], [endVirama, "~"],
  [shortI, "f"], [reph, "Z"], [raBelow, "z"],
  ["०", "å"], ["१", "ƒ"], ["२", "„"], ["३", "…"], ["४", "†"], ["५", "‡"], ["६", "ˆ"], ["७", "‰"], ["८", "Š"], ["९", "‹"],
  ["।", "A"], ["॥", "AA"], ["॰", "ñ"], ["ऽ", "•"],
  [".", "-"], ["-", "&"], [",", "]"], ["/", "@"], ["?", "\\"], [";", "("], ["(", "¼"], [")", "½"], ["{", "¿"], ["}", "À"],
  ["=", "¾"], [":", "%"], ["‘", "^"], ["’", "*"], ["“", "Þ"], ["”", "ß"], ["'", "*"], ["\"", "Þ"],
];

/** A lookup by first character, each list longest key first. */
function table(pairs: [string, string][], key = (text: string) => text) {
  const byFirst = new Map<string, [string, string][]>();
  for (const [from, to] of pairs) {
    const pair: [string, string] = [key(from), to];
    const list = byFirst.get(pair[0][0]) ?? [];
    if (!list.some(([key]) => key === pair[0])) list.push(pair);
    byFirst.set(pair[0][0], list);
  }
  for (const list of byFirst.values()) list.sort((a, b) => b[0].length - a[0].length);
  return byFirst;
}

const fromKruti = table(kruti);
/** Unicode keys are matched after NFC and with the r below a letter marked. */
const markRaBelow = (text: string) => text.normalize("NFC").replace(/(?<=[\u0915-\u0939\u0958-\u095F\u093C])\u094D\u0930/g, raBelow);
const fromUnicode = table(unicode, markRaBelow);

function replaceAll(text: string, lookup: Map<string, [string, string][]>) {
  let out = "";
  for (let i = 0; i < text.length;) {
    const match = lookup.get(text[i])?.find(([key]) => text.startsWith(key, i));
    if (match) {
      out += match[1];
      i += match[0].length;
    } else out += text[i++];
  }
  return out;
}

/** Where the letter cluster ending at `end` (a consonant, maybe with a nukta) starts, joined letters included. */
function clusterStart(chars: string[], end: number) {
  let at = end;
  if (chars[at] === nukta) at--;
  if (!isConsonant(chars[at])) return -1;
  while (chars[at - 1] === virama && (isConsonant(chars[at - 2]) || (chars[at - 2] === nukta && isConsonant(chars[at - 3])))) {
    at -= chars[at - 2] === nukta ? 3 : 2;
  }
  return at;
}

/** Where the letter cluster starting at `start` ends (exclusive), joined letters included. */
function clusterEnd(chars: string[], start: number) {
  let at = start;
  if (!isConsonant(chars[at])) return start;
  at++;
  if (chars[at] === nukta) at++;
  while (chars[at] === virama && isConsonant(chars[at + 1])) {
    at += 2;
    if (chars[at] === nukta) at++;
  }
  return at;
}

/** Kruti Dev 010 text → Unicode Hindi. */
export function krutiToUnicode(input: string) {
  let text = input.replace(/\r\n?/g, "\n")
    // The r below a letter is sometimes typed after a space.
    .replace(/ (?=[ªz]|~j)/g, "")
    .replace(/Z{2,}/g, "Z")
    // A dash on its own is a dash, not दृ or कृ.
    .replace(/[–—](?=\s|$|\d)/g, "&")
    // Word processors turn ' and " (श् and ष्) into curly quotes inside words.
    .replace(/[‘’](?=[A-Za-z])/g, "\"").replace(/[“”](?=[A-Za-z])/g, "'");
  text = replaceAll(text, fromKruti);

  // The short i sign goes after the letters it was typed before (with any ं typed next to it).
  let chars = [...text];
  for (let i = 0; i < chars.length; i++) {
    if (chars[i] !== shortI) continue;
    let marks = "";
    let next = i + 1;
    while (chars[next] === "ं" || chars[next] === "ँ") marks += chars[next++];
    const end = clusterEnd(chars, next);
    chars.splice(i, end - i, ...chars.slice(next, end), "ि", ...marks);
  }

  // The reph goes before the letters (and vowel signs) it was typed after.
  for (let i = 0; i < chars.length; i++) {
    if (chars[i] !== reph) continue;
    let at = i - 1;
    while (at >= 0 && isSign(chars[at]) && chars[at] !== nukta) at--;
    const start = at >= 0 ? clusterStart(chars, at) : -1;
    if (start < 0) {
      chars.splice(i, 1, "र", virama);
      i++;
      continue;
    }
    chars.splice(i, 1);
    chars.splice(start, 0, "र", virama);
    i++;
  }
  text = chars.join("");

  // Tidy the order of marks, as Unicode expects it.
  text = text
    .replace(/्ा/g, "") // a half letter and the upright stroke make the full letter
    .replace(/्([\u093E-\u094C])/g, "$1")
    .replace(/््+/g, virama)
    .replace(/([ंँ]+)([\u093E-\u094C])/g, "$2$1")
    .replace(/([\u093E-\u094C])\u093C/g, "\u093C$1")
    .replace(/\u094D\u093C/g, "\u093C\u094D");
  text = text.replace(new RegExp(colonOrVisarga, "g"), (_, at: number, whole: string) => /[\u0900-\u097F]/.test(whole[at - 1] ?? "") ? "\u0903" : ":");
  return text.replace(new RegExp(`[${shortI}${reph}]`, "g"), "").normalize("NFC");
}

/** Unicode Hindi → Kruti Dev 010 text (to paste where the Kruti Dev font is used). English letters stay as they are. */
export function unicodeToKruti(input: string) {
  let chars = [...input.normalize("NFC").replace(/\r\n?/g, "\n").replace(/[\u200C\u200D]/g, "")];
  // Each "र्" before a letter becomes the reph, written after that letter and its vowel signs.
  for (let i = 0; i < chars.length - 2; i++) {
    if (chars[i] !== "र" || chars[i + 1] !== virama || !isConsonant(chars[i + 2]) || chars[i - 1] === virama) continue;
    let end = clusterEnd(chars, i + 2);
    while (isVowelSign(chars[end]) || chars[end] === "ॅ" || chars[end] === "ॉ") end++;
    chars.splice(i, end - i, ...chars.slice(i + 2, end), reph);
    i = end - 2;
  }
  // The short i sign is typed before its letters.
  for (let i = 0; i < chars.length; i++) {
    if (chars[i] !== "ि") continue;
    const start = clusterStart(chars, i - 1);
    if (start < 0) {
      chars[i] = shortI;
      continue;
    }
    chars.splice(i, 1);
    chars.splice(start, 0, shortI);
  }
  // A virama that is not followed by a letter is typed on its own.
  chars = chars.map((char, index) => char === virama && !isConsonant(chars[index + 1]) ? endVirama : char);
  return replaceAll(markRaBelow(chars.join("")), fromUnicode);
}

/** Whether text looks like Unicode Hindi (so it should be changed to Kruti Dev, not from it). */
export function looksLikeUnicodeHindi(text: string) {
  const hindi = text.match(/[\u0900-\u097F]/g)?.length ?? 0;
  const latin = text.match(/[A-Za-z]/g)?.length ?? 0;
  return hindi > 0 && hindi >= latin;
}
