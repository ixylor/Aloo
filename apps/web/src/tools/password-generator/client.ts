import { generatePassword, passwordStrength, type PasswordOptions } from "../../lib/everyday";

const $ = <T extends Element>(selector: string) => document.querySelector<T>(selector)!;
const form = $<HTMLFormElement>("#password-form");
const output = $<HTMLInputElement>("#password");
const slider = $<HTMLInputElement>("#length-slider");
const length = $<HTMLInputElement>("#length");
const strength = $<HTMLElement>("#strength");
const error = $<HTMLElement>("#password-error");
const copy = $<HTMLButtonElement>("#copy-password");
const strengthWords = { weak: "Weak", fair: "Fair", strong: "Strong" };

const checked = (name: string) => form.querySelector<HTMLInputElement>(`input[name=${name}]`)!.checked;

function readLength() {
  const value = Math.round(length.valueAsNumber);
  return Number.isFinite(value) ? Math.min(128, Math.max(8, value)) : 20;
}

function makeNew() {
  const options: PasswordOptions = {
    length: readLength(),
    lower: checked("lower"), upper: checked("upper"), digits: checked("digits"), symbols: checked("symbols"),
    avoidLookAlike: checked("avoidLookAlike"),
  };
  if (!options.lower && !options.upper && !options.digits && !options.symbols) {
    output.value = "";
    strength.textContent = "";
    error.textContent = "Choose at least one kind of character.";
    return;
  }
  error.textContent = "";
  output.value = generatePassword(options);
  const level = passwordStrength(output.value);
  strength.dataset.level = level;
  strength.textContent = `Strength: ${strengthWords[level]}`;
}

slider.addEventListener("input", () => { length.value = slider.value; makeNew(); });
length.addEventListener("input", () => {
  if (length.value === "") return;
  slider.value = String(readLength());
  makeNew();
});
length.addEventListener("change", () => { length.value = String(readLength()); slider.value = length.value; makeNew(); });
form.addEventListener("change", (event) => { if ((event.target as HTMLInputElement).type === "checkbox") makeNew(); });
form.addEventListener("submit", (event) => event.preventDefault());
$("#new-password").addEventListener("click", makeNew);
output.addEventListener("focus", () => output.select());

copy.addEventListener("click", async () => {
  if (!output.value) return;
  try {
    await navigator.clipboard.writeText(output.value);
    copy.textContent = "Copied";
  } catch {
    output.select();
    copy.textContent = document.execCommand("copy") ? "Copied" : "Press Ctrl+C to copy";
  }
  setTimeout(() => { copy.textContent = "Copy"; }, 2000);
});

makeNew();
