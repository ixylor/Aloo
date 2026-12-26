import type { CsvConversion, Delimiter } from "../../lib/text";
import { textTool } from "../shared/text-tool";
import { renderTable } from "../shared/text-preview";
import { compute } from "./compute";

const options = document.querySelector<HTMLFieldSetElement>("#csv-options")!;
const delimiter = options.querySelector<HTMLSelectElement>("select[name=delimiter]")!;
const header = options.querySelector<HTMLInputElement>("input[name=header]")!;
const section = document.querySelector<HTMLElement>("#csv-preview-section")!;
const note = document.querySelector<HTMLElement>("#csv-preview-note")!;
const preview = document.querySelector<HTMLElement>("#csv-preview")!;
const names: Record<Delimiter, string> = { ",": "comma", ";": "semicolon", "\t": "tab" };

const tool = textTool({
  compute,
  settings: () => ({ delimiter: delimiter.value as Delimiter | "auto", header: header.checked }),
  worker: () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
  fileName: "converted",
  render(result: CsvConversion) {
    renderTable(preview, result.preview, header.checked);
    const shown = Math.min(result.rows, 50);
    note.textContent = `${result.rows.toLocaleString()} ${result.rows === 1 ? "row" : "rows"}`
      + (result.rows > shown ? `, showing the first ${shown}` : "")
      + (delimiter.value === "auto" ? `. Separator found: ${names[result.delimiter]}.` : ".");
    section.hidden = false;
    return result.json;
  },
  reset() {
    section.hidden = true;
    preview.replaceChildren();
  },
});
options.addEventListener("change", () => void tool.update());
