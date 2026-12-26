import { formatDuration } from "../../lib/text";
import { textTool } from "../shared/text-tool";
import { compute, type Stats } from "./compute";

const cells = [...document.querySelectorAll<HTMLElement>("#word-stats [data-stat]")];
const number = new Intl.NumberFormat();
const show = (key: string, value: number) => key.endsWith("Seconds") ? formatDuration(value) : number.format(value);

textTool({
  compute,
  worker: () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
  fileName: "word-count",
  render(stats: Stats) {
    return cells.map((cell) => {
      cell.textContent = show(cell.dataset.stat!, stats[cell.dataset.stat as keyof Stats]);
      return `${cell.previousElementSibling!.textContent}: ${cell.textContent}`;
    }).join("\n");
  },
  reset() {
    for (const cell of cells) cell.textContent = show(cell.dataset.stat!, 0);
  },
});
