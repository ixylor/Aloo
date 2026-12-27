// Windows Devanagari Inscript (00000439), plain and Shift columns.
export const inscriptKeys: Readonly<Record<string, readonly [string, string]>> = {
  Backquote: ["\u094a", "\u0912"],
  Digit1: ["1", "ऍ"], Digit2: ["2", "ॅ"], Digit3: ["3", "्र"], Digit4: ["4", "र्"],
  Digit5: ["5", "ज्ञ"], Digit6: ["6", "त्र"], Digit7: ["7", "क्ष"], Digit8: ["8", "श्र"],
  Digit9: ["9", "("], Digit0: ["0", ")"], Minus: ["-", "ः"], Equal: ["ृ", "ऋ"],
  KeyQ: ["ौ", "औ"], KeyW: ["ै", "ऐ"], KeyE: ["ा", "आ"], KeyR: ["ी", "ई"],
  KeyT: ["ू", "ऊ"], KeyY: ["ब", "भ"], KeyU: ["ह", "ङ"], KeyI: ["ग", "घ"],
  KeyO: ["द", "ध"], KeyP: ["ज", "झ"], BracketLeft: ["ड", "ढ"], BracketRight: ["\u093c", "ञ"],
  Backslash: ["ॉ", "ऑ"],
  KeyA: ["ो", "ओ"], KeyS: ["े", "ए"], KeyD: ["्", "अ"], KeyF: ["ि", "इ"],
  KeyG: ["ु", "उ"], KeyH: ["प", "फ"], KeyJ: ["र", "\u0931"], KeyK: ["क", "ख"],
  KeyL: ["त", "थ"], Semicolon: ["च", "छ"], Quote: ["ट", "ठ"],
  KeyZ: ["\u0946", "\u090e"], KeyX: ["ं", "ँ"], KeyC: ["म", "ण"], KeyV: ["न", "\u0929"],
  KeyB: ["व", "\u0934"], KeyN: ["ल", "ळ"], KeyM: ["स", "श"],
  Comma: [",", "ष"], Period: [".", "।"], Slash: ["य", "\u095f"],
};

export function inscriptText(code: string, shift: boolean) {
  return Object.hasOwn(inscriptKeys, code) ? inscriptKeys[code][shift ? 1 : 0] : undefined;
}

export function tidyTypingText(text: string) {
  return text.trim().replace(/\s+/gu, " ");
}

type TypingMistake =
  | { kind: "wrong"; expected: string; typed: string }
  | { kind: "missing"; expected: string; typed: "" }
  | { kind: "extra"; expected: ""; typed: string };

const MATCH = 1, WRONG = 2, MISSING = 3, EXTRA = 4, UNFINISHED = 5;

function alignWords(expected: string[], typed: string[], allowUnfinished: boolean) {
  let correct = 0;
  while (correct < typed.length && expected[correct] === typed[correct]) correct++;
  const details: TypingMistake[] = [];
  if (correct === typed.length) return { correct, details };

  expected = expected.slice(correct);
  typed = typed.slice(correct);
  const count = typed.length;
  const last = typed[count - 1];
  const unfinished = (word: string) => allowUnfinished && word !== last && word.startsWith(last);

  // A straight comparison supplies an upper bound. An alignment with that many
  // edits cannot drift farther than that many words from the diagonal.
  let bound = 0;
  for (let i = 0; i < count; i++) {
    const word = expected[i];
    if (word !== typed[i] && !(i === count - 1 && word && unfinished(word))) bound++;
  }

  // Minimise edits first, then keep as many exact matches as possible.
  const penalty = count + 1;
  const lastColumn = Math.min(expected.length, count + bound);
  const trace: Uint8Array[] = [];
  let previous = Float64Array.from({ length: Math.min(bound, lastColumn) + 1 }, (_, i) => i * penalty);
  let previousStart = 0;
  for (let i = 1; i <= count; i++) {
    const start = Math.max(0, i - bound);
    const end = Math.min(lastColumn, i + bound);
    const scores = new Float64Array(end - start + 1);
    const steps = new Uint8Array(scores.length);
    for (let j = start; j <= end; j++) {
      const column = j - start;
      let best = (previous[j - previousStart] ?? Infinity) + penalty;
      let step = EXTRA;
      if (j > 0) {
        const word = expected[j - 1];
        const diagonal = word === typed[i - 1] ? MATCH : i === count && unfinished(word) ? UNFINISHED : WRONG;
        const score = (previous[j - 1 - previousStart] ?? Infinity)
          + (diagonal === MATCH ? -1 : diagonal === WRONG ? penalty : 0);
        if (score <= best) {
          best = score;
          step = diagonal;
        }
        const missing = (scores[column - 1] ?? Infinity) + penalty;
        if (missing < best) {
          best = missing;
          step = MISSING;
        }
      }
      scores[column] = best;
      steps[column] = step;
    }
    trace.push(steps);
    previous = scores;
    previousStart = start;
  }

  // Finish at the best matching prefix. The unread tail carries no penalty.
  let end = 0;
  for (let column = 1; column < previous.length; column++) {
    if (previous[column] < previous[end] || (previous[column] === previous[end]
      && Math.abs(column + previousStart - count) < Math.abs(end + previousStart - count))) end = column;
  }

  let i = count;
  let j = end + previousStart;
  while (i > 0 || j > 0) {
    const step = i === 0 ? MISSING : trace[i - 1][j - Math.max(0, i - bound)];
    if (step === MISSING) {
      details.push({ kind: "missing", expected: expected[--j], typed: "" });
    } else if (step === EXTRA) {
      details.push({ kind: "extra", expected: "", typed: typed[--i] });
    } else {
      i--;
      j--;
      if (step === MATCH) correct++;
      if (step === WRONG) details.push({ kind: "wrong", expected: expected[j], typed: typed[i] });
    }
  }
  return { correct, details: details.reverse() };
}

export function typingResult({ passage, typed, seconds }: { passage: string; typed: string; seconds: number }) {
  const text = tidyTypingText(typed);
  const expected = tidyTypingText(passage).normalize("NFC");
  const { correct, details } = alignWords(
    expected ? expected.split(" ") : [],
    text ? text.normalize("NFC").split(" ") : [],
    !/\s$/u.test(typed),
  );
  const characters = [...text].length;
  const mistakes = details.length;
  const minutes = seconds > 0 ? seconds / 60 : 0;
  const speed = minutes ? characters / 5 / minutes : 0;
  const net = minutes ? Math.max(0, speed - mistakes / minutes) : 0;
  const accuracy = correct + mistakes ? correct / (correct + mistakes) * 100 : 0;
  return { characters, speed, net, correct, mistakes, accuracy, details };
}
