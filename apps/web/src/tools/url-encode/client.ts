import { textTool } from "../shared/text-tool";
import { compute } from "./compute";

const buttons = [...document.querySelectorAll<HTMLButtonElement>("#url-direction button")];
const scope = document.querySelector<HTMLFieldSetElement>("#url-scope")!;
let decode = false;

const tool = textTool({
  compute,
  settings: () => ({ decode, whole: scope.querySelector<HTMLInputElement>("input:checked")!.value === "whole" }),
  worker: () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
  fileName: "url",
  render: (text: string) => text,
});

for (const button of buttons) {
  button.addEventListener("click", () => {
    decode = button.dataset.decode === "true";
    for (const other of buttons) other.setAttribute("aria-pressed", String(other === button));
    void tool.update();
  });
}
scope.addEventListener("change", () => void tool.update());
