import { contrast, formatColor, parseColor, type Rgb } from "../../lib/color";

const $ = <T extends Element>(selector: string) => document.querySelector<T>(selector)!;
const picker = $<HTMLInputElement>("#color-picker");
const colorStatus = $<HTMLElement>("#color-status");
let formatted = formatColor(parseColor(picker.value)!.rgb);
const formats = (Object.keys(formatted) as Array<keyof typeof formatted>).map((key) => ({
  key,
  input: $<HTMLInputElement>(`#color-${key}`),
  copy: $<HTMLButtonElement>(`#copy-${key}`),
}));

const adjustedMessage = "Showing the closest colour your screen can display.";
const invalidMessage = "Can't read this colour. Check the value and try again.";

function showStatus(status: HTMLElement, message: string, error = false) {
  status.textContent = message;
  status.toggleAttribute("data-error", error);
}

function updateFormats(rgb: Rgb, editing?: HTMLInputElement) {
  formatted = formatColor(rgb);
  picker.value = formatted.hex;
  for (const { key, input, copy } of formats) {
    if (input !== editing) input.value = formatted[key];
    input.removeAttribute("aria-invalid");
    copy.disabled = false;
  }
}

for (const { key, input, copy } of formats) {
  input.addEventListener("input", () => {
    const parsed = parseColor(input.value);
    if (!parsed) {
      input.setAttribute("aria-invalid", "true");
      copy.disabled = true;
      showStatus(colorStatus, invalidMessage, true);
      return;
    }
    updateFormats(parsed.rgb, input);
    showStatus(colorStatus, parsed.adjusted ? adjustedMessage : "");
  });
  input.addEventListener("blur", () => {
    if (!input.hasAttribute("aria-invalid")) input.value = formatted[key];
  });
  copy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(formatted[key]);
      showStatus(colorStatus, `${key.toUpperCase()} copied.`);
    } catch {
      input.focus();
      input.select();
      showStatus(colorStatus, "Couldn't copy automatically. Copy the selected value.");
    }
  });
}

picker.addEventListener("input", () => {
  const parsed = parseColor(picker.value);
  if (!parsed) return;
  updateFormats(parsed.rgb);
  showStatus(colorStatus, "");
});

const text = $<HTMLInputElement>("#contrast-text");
const background = $<HTMLInputElement>("#contrast-background");
const contrastStatus = $<HTMLElement>("#contrast-status");
const contrastResult = $<HTMLElement>("#contrast-result");
const sample = $<HTMLElement>("#contrast-sample");
const ratio = $<HTMLElement>("#contrast-ratio");
const ratings = {
  normalAA: $("#normal-aa"), normalAAA: $("#normal-aaa"),
  largeAA: $("#large-aa"), largeAAA: $("#large-aaa"),
};

function readColor(input: HTMLInputElement) {
  const parsed = parseColor(input.value);
  if (parsed) input.removeAttribute("aria-invalid");
  else input.setAttribute("aria-invalid", "true");
  return parsed;
}

function showContrast() {
  const foreground = readColor(text);
  const backdrop = readColor(background);
  if (!foreground || !backdrop) {
    contrastResult.hidden = true;
    showStatus(contrastStatus, invalidMessage, true);
    return;
  }
  const { r, g, b } = foreground.rgb;
  sample.style.color = `rgb(${r}, ${g}, ${b})`;
  const { r: red, g: green, b: blue } = backdrop.rgb;
  sample.style.backgroundColor = `rgb(${red}, ${green}, ${blue})`;
  const result = contrast(foreground.rgb, backdrop.rgb);
  ratio.textContent = `${result.ratio} : 1`;
  for (const key of Object.keys(ratings) as Array<keyof typeof ratings>) {
    ratings[key].textContent = result[key] ? "Pass" : "Fail";
  }
  contrastResult.hidden = false;
  showStatus(contrastStatus, foreground.adjusted || backdrop.adjusted ? adjustedMessage : "");
}

text.addEventListener("input", showContrast);
background.addEventListener("input", showContrast);
$("#contrast-swap").addEventListener("click", () => {
  [text.value, background.value] = [background.value, text.value];
  showContrast();
});
showContrast();
