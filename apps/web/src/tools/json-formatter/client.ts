import { textTool } from "../shared/text-tool";
import { compute } from "./compute";

const buttons = [...document.querySelectorAll<HTMLButtonElement>("#json-modes button")];
const indent = document.querySelector<HTMLSelectElement>("#json-indent")!;
const ok = document.querySelector<HTMLElement>("#json-ok")!;
const where = document.querySelector<HTMLElement>("#json-where")!;
const excerpt = document.querySelector<HTMLElement>("#json-excerpt")!;
const go = document.querySelector<HTMLButtonElement>("#json-go")!;
const lineBreak = /\r\n|\r|\n/g;
let minify = false;
let errorLine = 0;

const tool = textTool({
  compute,
  settings: () => ({ minify, indent: indent.value }),
  worker: () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
  fileName: "formatted",
  render(text: string) {
    ok.hidden = false;
    return text;
  },
  reset() {
    ok.hidden = true;
    where.hidden = true;
    errorLine = 0;
  },
  failed(message) {
    const line = Number(/^Line (\d+)/.exec(message)?.[1]);
    if (!line) return;
    errorLine = line;
    // Show the line with the problem and the lines around it.
    const lines = tool.inputs[0].value.split(/\r\n|\r|\n/, line + 1);
    const rows: HTMLElement[] = [];
    for (let number = Math.max(1, line - 1); number <= Math.min(lines.length, line + 1); number++) {
      const text = lines[number - 1];
      const row = document.createElement(number === line ? "mark" : "div");
      const label = document.createElement("span");
      label.textContent = String(number).padStart(4) + "  ";
      row.append(label, text.length > 300 ? text.slice(0, 300) + "…" : text || " ");
      rows.push(row);
    }
    excerpt.replaceChildren(...rows);
    go.textContent = `Go to line ${line}`;
    where.hidden = false;
  },
});

/** Selects a line in the text box. */
function selectLine(line: number) {
  const input = tool.inputs[0];
  const text = input.value;
  let start = 0;
  lineBreak.lastIndex = 0;
  for (let i = 1; i < line; i++) {
    const found = lineBreak.exec(text);
    if (!found) break;
    start = lineBreak.lastIndex;
  }
  lineBreak.lastIndex = start;
  const end = lineBreak.exec(text)?.index ?? text.length;
  input.focus();
  input.setSelectionRange(start, end);
}

for (const button of buttons) {
  button.addEventListener("click", () => {
    minify = button.dataset.minify === "true";
    for (const other of buttons) other.setAttribute("aria-pressed", String(other === button));
    void tool.update();
  });
}
indent.addEventListener("change", () => {
  if (minify) buttons[0].click();
  else void tool.update();
});
go.addEventListener("click", () => { if (errorLine) selectLine(errorLine); });
