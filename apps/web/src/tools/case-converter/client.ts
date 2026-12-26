import type { CaseMode } from "../../lib/text";
import { textTool } from "../shared/text-tool";
import { compute } from "./compute";

const buttons = [...document.querySelectorAll<HTMLButtonElement>("#case-modes button")];
let mode = "upper" as CaseMode;

const tool = textTool({
  compute,
  settings: () => ({ mode }),
  worker: () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
  fileName: "changed-case",
  render: (text: string) => text,
});

for (const button of buttons) {
  button.addEventListener("click", () => {
    mode = button.dataset.mode as CaseMode;
    for (const other of buttons) other.setAttribute("aria-pressed", String(other === button));
    void tool.update();
  });
}
