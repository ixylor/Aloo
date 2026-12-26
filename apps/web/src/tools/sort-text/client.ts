import type { SortMode } from "../../lib/text";
import { textTool } from "../shared/text-tool";
import { compute } from "./compute";

const options = document.querySelector<HTMLFieldSetElement>("#sort-options")!;
const buttons = [...options.querySelectorAll<HTMLButtonElement>("#sort-modes button")];
const checked = (name: string) => options.querySelector<HTMLInputElement>(`input[name=${name}]`)!.checked;
let mode: SortMode = "az";

const tool = textTool({
  compute,
  settings: () => ({ mode, numeric: checked("numeric"), ignoreCase: checked("ignoreCase") }),
  worker: () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
  fileName: "sorted",
  render: (text: string) => text,
});

for (const button of buttons) {
  button.addEventListener("click", () => {
    mode = button.dataset.mode as SortMode;
    for (const other of buttons) other.setAttribute("aria-pressed", String(other === button));
    void tool.update();
  });
}
options.addEventListener("change", () => void tool.update());
