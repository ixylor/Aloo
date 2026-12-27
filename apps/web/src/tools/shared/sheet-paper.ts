import { papers, type Size } from "../../lib/print-sheet";

export function ownSize(group: HTMLElement): Size {
  const [width, height] = group.querySelectorAll<HTMLInputElement>("input");
  return { width: width.valueAsNumber, height: height.valueAsNumber };
}

export function sheetPaper(prefix: string) {
  const select = document.querySelector<HTMLSelectElement>(`#${prefix}-paper`)!;
  const own = document.querySelector<HTMLElement>(`#${prefix}-own-paper`)!;
  return {
    get preset() { return select.value; },
    get size() { return select.value === "own" ? ownSize(own) : papers[select.value as keyof typeof papers]; },
    update() { own.hidden = select.value !== "own"; },
  };
}
