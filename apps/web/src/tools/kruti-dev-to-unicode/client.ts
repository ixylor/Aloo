import { looksLikeUnicodeHindi } from "../../lib/kruti-dev";
import { textTool } from "../shared/text-tool";
import { compute, type KrutiMode } from "./compute";

const buttons = [...document.querySelectorAll<HTMLButtonElement>("#kruti-modes button")];
const input = document.querySelector<HTMLTextAreaElement>("#text-input-0")!;
const output = document.querySelector<HTMLTextAreaElement>("#text-output")!;
const hintLine = document.querySelector<HTMLElement>("#kruti-hint")!;
let mode: KrutiMode = "to-unicode";

/** Says so when the text looks like it should go the other way. */
function hint() {
  const text = input.value;
  if (!text.trim()) hintLine.textContent = "";
  else if (mode === "to-unicode" && looksLikeUnicodeHindi(text)) {
    hintLine.textContent = "This looks like Unicode Hindi already. Choose Unicode → Kruti Dev to change it to Kruti Dev.";
  } else if (mode === "to-kruti" && !looksLikeUnicodeHindi(text)) {
    hintLine.textContent = "This doesn't look like Unicode Hindi. Choose Kruti Dev → Unicode to read Kruti Dev text.";
  } else hintLine.textContent = "";
}

const tool = textTool({
  compute,
  settings: () => ({ mode }),
  worker: () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
  fileName: "converted",
  render: (text: string) => {
    hint();
    return text;
  },
  reset: hint,
});

function choose(next: KrutiMode) {
  mode = next;
  for (const button of buttons) button.setAttribute("aria-pressed", String(button.dataset.mode === next));
  output.lang = next === "to-unicode" ? "hi" : "en";
  void tool.update();
}

for (const button of buttons) button.addEventListener("click", () => choose(button.dataset.mode as KrutiMode));
output.lang = "hi";
