import { diffAsText, diffSummary, pairChanges, type LineChange } from "../../lib/text";
import { textTool } from "../shared/text-tool";
import { compute, heavy } from "./compute";

const view = document.querySelector<HTMLFieldSetElement>("#diff-view")!;
const section = document.querySelector<HTMLElement>("#diff-section")!;
const summary = document.querySelector<HTMLElement>("#diff-summary")!;
const note = document.querySelector<HTMLElement>("#diff-note")!;
const diff = document.querySelector<HTMLElement>("#diff")!;
/** Most rows drawn on the page; the full comparison is still in Copy and Download. */
const maxRows = 5000;
let changes: LineChange[] = [];

function cell(tag: string, className: string, text = "") {
  const element = document.createElement(tag);
  if (className) element.className = className;
  element.textContent = text;
  return element;
}

/** A line's text, marked as removed (<del>) or added (<ins>) where it changed. */
function line(change: LineChange | undefined) {
  if (!change) return "";
  if (change.type === "same") return change.text;
  const mark = cell(change.type === "removed" ? "del" : "ins", "", change.text);
  mark.dataset.change = change.type;
  return mark;
}

function draw() {
  const inline = view.querySelector<HTMLInputElement>("input:checked")!.value === "inline";
  let before = 0;
  let after = 0;
  if (inline) {
    const rows = changes.slice(0, maxRows).map((change) => {
      const row = cell("div", "row");
      row.append(
        cell("span", "num", change.type === "added" ? "" : String(++before)),
        cell("span", "num", change.type === "removed" ? "" : String(++after)),
      );
      const text = cell("span", "");
      text.append(line(change));
      row.append(text);
      return row;
    });
    diff.replaceChildren(...rows);
  } else {
    const table = document.createElement("table");
    const body = document.createElement("tbody");
    for (const { left, right } of pairChanges(changes).slice(0, maxRows)) {
      const row = document.createElement("tr");
      const leftCell = cell("td", "");
      const rightCell = cell("td", "");
      leftCell.append(line(left));
      rightCell.append(line(right));
      row.append(cell("td", "num", left ? String(++before) : ""), leftCell, cell("td", "num", right ? String(++after) : ""), rightCell);
      body.append(row);
    }
    const head = document.createElement("thead");
    head.className = "sr-only";
    const titles = document.createElement("tr");
    for (const title of ["Line", "Original", "Line", "Changed"]) titles.append(cell("th", "", title));
    head.append(titles);
    // The line numbers take little room; the words share the rest.
    const widths = document.createElement("colgroup");
    for (const name of ["num", "", "num", ""]) widths.append(cell("col", name));
    table.append(widths, head, body);
    diff.replaceChildren(table);
  }
  note.textContent = changes.length > maxRows ? `Showing the first ${maxRows.toLocaleString()} lines. Download the result to see every change.` : "";
}

textTool({
  compute,
  heavy,
  worker: () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
  fileName: "changes",
  render(result: LineChange[]) {
    changes = result;
    const { added, removed, text } = diffSummary(changes);
    summary.textContent = added || removed ? text : "The texts are the same.";
    section.hidden = false;
    draw();
    return diffAsText(changes);
  },
  reset() {
    changes = [];
    section.hidden = true;
    diff.replaceChildren();
  },
});
view.addEventListener("change", () => { if (changes.length) draw(); });
