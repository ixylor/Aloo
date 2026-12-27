import { a4, labelSheets, labelSizes, splitLabels, type LabelSize } from "../../lib/labels";

const options = document.querySelector<HTMLElement>("[data-label-options]")!;
const output = document.querySelector<HTMLElement>(".label-output")!;
const pages = output.querySelector<HTMLElement>("[data-label-pages]")!;
const probe = output.querySelector<HTMLElement>(".label-box")!;
const list = options.querySelector<HTMLTextAreaElement>("textarea")!;
const status = options.querySelector<HTMLElement>("[data-label-status]")!;
const warning = options.querySelector<HTMLElement>("[data-label-warning]")!;
const print = options.querySelector<HTMLButtonElement>("[data-print-labels]")!;
const ownSize = options.querySelector<HTMLElement>("[data-own-size]")!;
const input = (name: string) => options.querySelector<HTMLInputElement>(`input[name="${name}"]`)!;
const select = (name: string) => options.querySelector<HTMLSelectElement>(`select[name="${name}"]`)!;
const number = (name: string) => input(name).valueAsNumber;
const startAt = input("startAt");
let revision = 0;

const pageRule = new CSSStyleSheet();
pageRule.replaceSync("@page { size: A4; margin: 0; }");
document.adoptedStyleSheets.push(pageRule);

new ResizeObserver(([entry]) => {
  const fullWidth = a4.width * 96 / 25.4;
  output.style.setProperty("--preview-scale", String(Math.min(1, entry.contentRect.width / fullWidth)));
}).observe(output);

function labelText(lines: string[]) {
  const text = document.createElement("div");
  text.dir = "auto";
  const first = document.createElement("span");
  first.textContent = lines[0];
  text.append(first);
  if (lines.length > 1) {
    const rest = document.createElement("span");
    rest.textContent = "\n" + lines.slice(1).join("\n");
    text.append(rest);
  }
  return text;
}

function fitLabel(text: HTMLElement, preferred: number) {
  probe.replaceChildren(text);
  function fits(points: number) {
    probe.style.fontSize = `${points}pt`;
    return probe.scrollWidth <= probe.clientWidth && probe.scrollHeight <= probe.clientHeight;
  }

  if (fits(preferred)) return { points: preferred, fits: true };
  if (!fits(6)) return { points: 6, fits: false };
  // Find the largest fitting size in half-point steps.
  let low = 12;
  let high = preferred * 2;
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (fits(middle / 2)) low = middle;
    else high = middle;
  }
  return { points: low / 2, fits: true };
}

async function update() {
  const current = ++revision;
  print.disabled = true;
  output.hidden = true;
  pages.replaceChildren();
  probe.replaceChildren();
  status.textContent = warning.textContent = "";
  delete status.dataset.state;

  const selected = select("size").value;
  ownSize.hidden = selected !== "own";
  const size: LabelSize = labelSizes.find(({ id }) => id === selected) ?? {
    width: number("width"), height: number("height"),
    columns: number("columns"), rows: number("rows"),
    gapX: number("gapX"), gapY: number("gapY"),
  };
  const perSheet = size.columns * size.rows;
  startAt.max = Number.isSafeInteger(perSheet) && perSheet > 0 ? String(perSheet) : "";
  const mode = input("label-mode").checked ? "blocks" : "lines";
  const labels = splitLabels(list.value, mode);
  const copies = number("copies");
  let sheets: ReturnType<typeof labelSheets>;
  try {
    sheets = labelSheets(labels.length, size, {
      copies, startAt: startAt.valueAsNumber, moveX: number("moveX"), moveY: number("moveY"),
    });
  } catch (error) {
    status.textContent = (error as Error).message;
    status.dataset.state = "error";
    return;
  }
  if (!sheets.length) return;

  output.style.setProperty("--label-width", `${size.width}mm`);
  output.style.setProperty("--label-height", `${size.height}mm`);
  output.style.setProperty("--label-padding", `${Math.min(size.width, size.height) / 8}mm`);
  output.style.setProperty("--label-align", select("align").value);
  output.style.setProperty("--label-weight", input("bold").checked ? "700" : "400");
  output.toggleAttribute("data-label-lines", input("lines").checked);
  output.hidden = false;

  const preferred = Number(select("textSize").value);
  const measured = new Map<string, ReturnType<typeof fitLabel>>();
  const keys = labels.map((lines) => lines.join("\n"));
  const preview = document.createDocumentFragment();
  let firstOverflow: number | undefined;
  let deadline = performance.now() + 8;
  for (const positions of sheets) {
    const page = document.createElement("div");
    page.className = "label-page";
    const sheet = document.createElement("div");
    sheet.dataset.labelSheet = "";
    page.append(sheet);
    preview.append(page);
    for (const { label, x, y } of positions) {
      if (performance.now() >= deadline) {
        await new Promise<void>((resume) => setTimeout(resume, 0));
        if (current !== revision) return;
        deadline = performance.now() + 8;
      }
      const key = keys[label];
      let fit = measured.get(key);
      const text = labelText(labels[label]);
      if (!fit) {
        fit = fitLabel(text, preferred);
        measured.set(key, fit);
      }
      if (!fit.fits) firstOverflow ??= label + 1;
      const box = document.createElement("div");
      box.className = "label-box";
      box.dataset.label = "";
      box.style.left = `${x}mm`;
      box.style.top = `${y}mm`;
      box.style.fontSize = `${fit.points}pt`;
      box.append(text);
      sheet.append(box);
    }
  }

  pages.append(preview);
  const count = labels.length * copies;
  status.textContent = `${count} label${count === 1 ? "" : "s"} on ${sheets.length} sheet${sheets.length === 1 ? "" : "s"}`;
  if (firstOverflow !== undefined) warning.textContent = `Label ${firstOverflow} is too long for this size.`;
  print.disabled = false;
}

options.addEventListener("input", () => void update());
print.addEventListener("click", () => window.print());
void update();
