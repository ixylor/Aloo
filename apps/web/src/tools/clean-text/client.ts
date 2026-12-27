import { defaultCleanOptions, describeCounts, type CleanCounts, type CleanOptions } from "../../lib/clean-text";
import { textTool } from "../shared/text-tool";
import { compute } from "./compute";

const options = document.querySelector<HTMLFieldSetElement>("#clean-options")!;
const list = document.querySelector<HTMLUListElement>("#clean-counts")!;

function settings(): CleanOptions {
  const chosen = { ...defaultCleanOptions };
  for (const name of Object.keys(chosen) as (keyof CleanOptions)[]) {
    chosen[name] = options.querySelector<HTMLInputElement>(`input[name=${name}]`)!.checked;
  }
  return chosen;
}

function showCounts(counts?: CleanCounts) {
  const said = counts ? describeCounts(counts) : [];
  list.replaceChildren(...(counts && !said.length ? ["Nothing needed cleaning."] : said).map((line) => {
    const item = document.createElement("li");
    item.textContent = line;
    return item;
  }));
  list.hidden = !list.children.length;
}

const tool = textTool({
  compute,
  settings,
  worker: () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
  fileName: "clean",
  render: ({ text, counts }: { text: string; counts: CleanCounts }) => {
    showCounts(counts);
    return text;
  },
  reset: () => showCounts(),
});

options.addEventListener("change", () => void tool.update());
