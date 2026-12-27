import { inscriptText, tidyTypingText, typingResult } from "../../lib/typing-score";
import { englishPassages } from "./passages-en";

const options = document.querySelector<HTMLFieldSetElement>("#typing-options")!;
const language = document.querySelector<HTMLSelectElement>("#typing-language")!;
const choice = document.querySelector<HTMLSelectElement>("#typing-passage-choice")!;
const time = document.querySelector<HTMLSelectElement>("#typing-time")!;
const hindiSettings = document.querySelector<HTMLElement>("#typing-hindi")!;
const keyboard = document.querySelector<HTMLSelectElement>("#typing-keyboard")!;
const keys = document.querySelector<HTMLDetailsElement>("#typing-keys")!;
const phone = document.querySelector<HTMLElement>("#typing-phone")!;
const custom = document.querySelector<HTMLElement>("#typing-custom")!;
const source = document.querySelector<HTMLTextAreaElement>("#typing-source")!;
const passage = document.querySelector<HTMLElement>("[data-passage]")!;
const answer = document.querySelector<HTMLTextAreaElement>("#typing-answer")!;
const message = document.querySelector<HTMLElement>("#typing-message")!;
const timer = document.querySelector<HTMLElement>("[role=timer]")!;
const finishButton = document.querySelector<HTMLButtonElement>("#typing-finish")!;
const resetButton = document.querySelector<HTMLButtonElement>("#typing-reset")!;
const result = document.querySelector<HTMLElement>("#typing-result")!;
const resultTitle = document.querySelector<HTMLElement>("#typing-result-title")!;
const limit = document.querySelector<HTMLInputElement>("#typing-limit")!;
const limitResult = document.querySelector<HTMLElement>("#typing-limit-result")!;
const reviewTitle = document.querySelector<HTMLElement>("#typing-review-title")!;
const mistakeList = document.querySelector<HTMLUListElement>("#typing-mistake-list")!;
const moreMistakes = document.querySelector<HTMLElement>("#typing-more-mistakes")!;

type Passage = { title: string; text: string };
let practice: readonly Passage[] = englishPassages;
let requestedLanguage = 0;
let passageText = "";
let words: HTMLElement[] = [];
let currentWord = -1;
let started: number | undefined;
let interval: number | undefined;
let mistakePercent = 0;

const duration = () => Number(time.value) * 60;
const usingInscript = () => language.value === "hi" && keyboard.value === "inscript";

function showTime(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  const formatted = `${minutes}:${String(seconds % 60).padStart(2, "0")}`;
  if (timer.textContent !== formatted) timer.textContent = formatted;
}

function pointToWord() {
  const beforeCaret = answer.value.slice(0, answer.selectionStart).trimStart();
  const index = beforeCaret.match(/\s+/gu)?.length ?? 0;
  if (index === currentWord) return;
  words[currentWord]?.removeAttribute("aria-current");
  currentWord = index;
  const word = words[index];
  if (!word) return;

  word.setAttribute("aria-current", "true");
  if (word.offsetTop < passage.scrollTop) passage.scrollTop = word.offsetTop;
  const bottom = word.offsetTop + word.offsetHeight;
  if (bottom > passage.scrollTop + passage.clientHeight) passage.scrollTop = bottom - passage.clientHeight;
}

function pickText() {
  if (choice.value === "own") return tidyTypingText(source.value);
  const first = Number(choice.value);
  if (!practice[first]) return "";
  const parts = [practice[first].text];
  let count = parts[0].split(" ").length;
  while (count <= duration()) {
    const next = practice[(first + parts.length) % practice.length].text;
    parts.push(next);
    count += next.split(" ").length;
  }
  return parts.join(" ");
}

function showPassage() {
  passageText = pickText();
  const fragment = document.createDocumentFragment();
  words = (passageText ? passageText.split(" ") : []).map((word, index) => {
    const span = document.createElement("span");
    span.textContent = word;
    if (index > 0) fragment.append(" ");
    fragment.append(span);
    return span;
  });
  passage.replaceChildren(fragment);
  passage.lang = answer.lang = language.value;
  passage.scrollTop = 0;
  currentWord = -1;
  answer.disabled = !passageText;
  custom.hidden = choice.value !== "own";
  pointToWord();
}

function reset() {
  window.clearInterval(interval);
  started = undefined;
  answer.value = "";
  answer.readOnly = false;
  options.disabled = false;
  result.hidden = true;
  finishButton.hidden = true;
  resetButton.textContent = "Start again";
  message.textContent = "";
  showTime(duration());
  showPassage();
}

function showKeyboard() {
  hindiSettings.hidden = language.value !== "hi";
  keys.hidden = !usingInscript();
  if (keys.hidden) phone.removeAttribute("data-no-code");
}

async function changeLanguage() {
  const revision = ++requestedLanguage;
  showKeyboard();
  choice.replaceChildren();
  practice = [];
  reset();
  try {
    const list = language.value === "hi" ? (await import("./passages-hi")).hindiPassages : englishPassages;
    if (revision !== requestedLanguage) return;
    practice = list;
    choice.replaceChildren(
      ...practice.map(({ title }, i) => new Option(title, String(i))),
      new Option("Your own text", "own"),
    );
    reset();
  } catch {
    if (revision !== requestedLanguage) return;
    choice.replaceChildren(new Option("Your own text", "own"));
    showPassage();
    message.textContent = "The practice passages could not open. Use your own text or choose the language again.";
  }
}

function showLimit() {
  const threshold = limit.valueAsNumber;
  limitResult.textContent = Number.isFinite(threshold) && limit.validity.valid
    ? `${mistakePercent <= threshold ? "Within your limit" : "Over your limit"} (${mistakePercent.toFixed(1)}% mistakes)`
    : "Enter a limit from 0 to 20.";
}

function finish(seconds: number) {
  const moveToResult = document.activeElement === finishButton || document.activeElement === answer;
  window.clearInterval(interval);
  started = undefined;
  answer.readOnly = true;
  options.disabled = false;
  finishButton.hidden = true;
  resetButton.textContent = "Try again";
  const remaining = duration() - seconds;
  showTime(remaining > 0 ? Math.max(1, Math.floor(remaining)) : 0);

  const score = typingResult({ passage: passageText, typed: answer.value, seconds });
  const { details, ...totals } = score;
  for (const [key, value] of Object.entries(totals)) {
    const field = result.querySelector<HTMLElement>(`[data-score="${key}"]`)!;
    field.textContent = Number.isInteger(value) ? String(value) : value.toFixed(1);
  }
  const checked = score.correct + score.mistakes;
  mistakePercent = checked ? score.mistakes / checked * 100 : 0;
  showLimit();

  mistakeList.lang = language.value;
  mistakeList.replaceChildren(...details.slice(0, 100).map(({ kind, expected, typed }) => {
    const row = document.createElement("li");
    row.textContent = kind === "wrong" ? `Expected “${expected}”. You typed “${typed}”.`
      : kind === "missing" ? `Missing “${expected}”.` : `Extra “${typed}”.`;
    return row;
  }));
  reviewTitle.hidden = mistakeList.hidden = details.length === 0;
  moreMistakes.hidden = details.length <= 100;
  result.hidden = false;
  if (moveToResult) resultTitle.focus();
}

function tick() {
  if (started === undefined) return;
  const elapsed = (performance.now() - started) / 1000;
  if (elapsed >= duration()) finish(duration());
  else showTime(Math.max(1, Math.floor(duration() - elapsed)));
}

function noteInput() {
  if (answer.readOnly) return;
  message.textContent = "";
  if (started === undefined && answer.value) {
    started = performance.now();
    options.disabled = true;
    finishButton.hidden = false;
    interval = window.setInterval(tick, 100);
  }
  pointToWord();
}

function preventPaste(event: Event) {
  event.preventDefault();
  message.textContent = "Pasting is off here. Type the words yourself.";
}

language.addEventListener("change", changeLanguage);
keyboard.addEventListener("change", () => { showKeyboard(); reset(); });
choice.addEventListener("change", reset);
time.addEventListener("change", reset);
source.addEventListener("input", reset);
resetButton.addEventListener("click", () => {
  reset();
  if (!answer.disabled) answer.focus();
});
finishButton.addEventListener("click", () => {
  if (started !== undefined) finish(Math.min(duration(), (performance.now() - started) / 1000));
});
limit.addEventListener("input", showLimit);
answer.addEventListener("input", noteInput);
answer.addEventListener("focus", pointToWord);
answer.addEventListener("selectionchange", pointToWord);
answer.addEventListener("click", pointToWord);
answer.addEventListener("keyup", pointToWord);
answer.addEventListener("paste", preventPaste);
answer.addEventListener("dragover", (event) => event.preventDefault());
answer.addEventListener("drop", preventPaste);
answer.addEventListener("beforeinput", (event) => {
  if (event.inputType.startsWith("insertFromPaste") || event.inputType === "insertFromDrop") preventPaste(event);
  tick();
  if (answer.readOnly) event.preventDefault();
});
answer.addEventListener("keydown", (event) => {
  tick();
  if (answer.readOnly || !usingInscript() || event.ctrlKey || event.altKey || event.metaKey || event.isComposing) return;
  if (!event.code) phone.setAttribute("data-no-code", "");
  const text = inscriptText(event.code, event.shiftKey);
  if (!text) return;
  event.preventDefault();
  // Use a native editing command so mapped keystrokes participate in undo.
  if (!document.execCommand("insertText", false, text)) {
    answer.setRangeText(text, answer.selectionStart, answer.selectionEnd, "end");
    noteInput();
  }
});

void changeLanguage();
