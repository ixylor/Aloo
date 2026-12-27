import { amountInWords } from "../../lib/money";
import { calculator, copyResult, element, readNumber } from "../shared/calculator";

const { find, input, live } = calculator("word-amount");
const actions = find<HTMLElement>("#word-actions");
const feedback = find<HTMLElement>("[data-copy-feedback]");
const upper = input("words-upper");
const value = input("words-value");
const words = { en: "", hi: "" };

live(() => {
  actions.hidden = true;
  const amount = readNumber(value, "Enter an amount to see it in words.");
  const english = amountInWords(amount, "en");
  words.en = upper.checked ? english.toUpperCase() : english;
  words.hi = amountInWords(amount, "hi");
  const hindi = element("p", words.hi);
  hindi.lang = "hi";
  actions.hidden = false;
  return [element("p", words.en), hindi];
});

actions.addEventListener("click", (event) => {
  const button = (event.target as Element).closest<HTMLButtonElement>("[data-copy]");
  const language = button?.dataset.copy;
  if (language === "en" || language === "hi") void copyResult(words[language], feedback);
});
