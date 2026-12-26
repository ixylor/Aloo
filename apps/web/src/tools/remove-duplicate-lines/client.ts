import { textTool } from "../shared/text-tool";
import { compute, type Result } from "./compute";

const options = document.querySelector<HTMLFieldSetElement>("#dedupe-options")!;
const summary = document.querySelector<HTMLElement>("#dedupe-summary")!;
const checked = (name: string) => options.querySelector<HTMLInputElement>(`input[name=${name}]`)!.checked;
const plural = (count: number, word: string) => `${count.toLocaleString()} ${word}${count === 1 ? "" : "s"}`;

const tool = textTool({
  compute,
  settings: () => ({ ignoreCase: checked("ignoreCase"), trim: checked("trim"), removeEmpty: checked("removeEmpty") }),
  worker: () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
  fileName: "unique-lines",
  render({ output, duplicates, empty }: Result) {
    summary.textContent = (duplicates ? `${plural(duplicates, "duplicate")} removed` : "No duplicates found")
      + (empty ? `, ${plural(empty, "empty line")} removed.` : ".");
    return output;
  },
  reset() { summary.textContent = ""; },
});
options.addEventListener("change", () => void tool.update());
