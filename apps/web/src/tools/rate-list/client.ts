import { rateGroups, type RateGroup } from "../../lib/rate-list";
import { fitPoints } from "../shared/fit-points";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.querySelector<T>(`#rate-${id}`)!;
const shop = $<HTMLInputElement>("shop");
const heading = $<HTMLInputElement>("heading");
const prices = $<HTMLTextAreaElement>("prices");
const footer = $<HTMLInputElement>("footer");
const design = $<HTMLSelectElement>("design");
const size = $<HTMLSelectElement>("size");
const paper = $("paper");
const pages = $("pages");
const probe = $("probe");
const status = $("status");
const print = $<HTMLButtonElement>("print");

const pageRule = new CSSStyleSheet();
pageRule.replaceSync("@page { size: A4; margin: 0; }");
document.adoptedStyleSheets.push(pageRule);

function previewScale(width: number) {
  paper.style.setProperty("--rate-zoom", String(Math.min(1, width / (210 * 96 / 25.4))));
}
new ResizeObserver(([entry]) => previewScale(entry.contentRect.width)).observe(paper);

function element(tag: string, className: string, text?: string) {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) {
    node.textContent = text;
    node.dir = "auto";
  }
  return node;
}

function sheet(columnCount: number) {
  const page = element("div", "rate-sheet");
  const header = element("div", "rate-header");
  if (shop.value.trim()) header.append(element("p", "rate-shop", shop.value.trim()));
  header.append(element("h3", "rate-heading", heading.value.trim() || "Rate list"));
  const body = element("div", "rate-columns");
  body.style.setProperty("--rate-columns", String(columnCount));
  const columns = Array.from({ length: columnCount }, () => element("div", "rate-column"));
  body.append(...columns);
  page.append(header, body);
  if (footer.value.trim()) page.append(element("p", "rate-footer", footer.value.trim()));
  return { page, body, columns };
}

function rateGroup({ title, rows }: RateGroup) {
  const group = element("div", "rate-group");
  if (title) group.append(element("h4", "", title));
  for (const [name, price] of rows) {
    const row = element("div", "rate-row");
    const leader = element("span", "rate-leader");
    leader.setAttribute("aria-hidden", "true");
    row.append(element("span", "", name), leader, element("span", "rate-price", price));
    group.append(row);
  }
  return group;
}

type Block = { node: HTMLElement; height: number };
const heightOf = (node: Element) => node.getBoundingClientRect().height;

function measure(blocks: HTMLElement[], columnCount: number, points: number) {
  paper.style.setProperty("--rate-font", `${points}pt`);
  const { page, body, columns } = sheet(columnCount);
  columns[0].append(...blocks);
  probe.replaceChildren(page);
  return { room: heightOf(body), blocks: blocks.map((node) => ({ node, height: heightOf(node) })) };
}

function columnsFor(blocks: Block[], room: number) {
  const columns: HTMLElement[][] = [[]];
  let remaining = room;
  for (const { node, height } of blocks) {
    if (height > remaining && columns[columns.length - 1].length) {
      columns.push([]);
      remaining = room;
    }
    columns[columns.length - 1].push(node);
    remaining -= height;
  }
  return columns;
}

// Preserve a named group when it fits on a fresh sheet. Split an oversized group at its rows.
function splitOversized(block: Block, room: number): Block[] {
  if (block.height <= room || block.node.children.length <= 1) return [block];
  const children = Array.from(block.node.children);
  const heights = children.map((child, index) =>
    (children[index + 1]?.getBoundingClientRect().top ?? child.getBoundingClientRect().bottom) -
      child.getBoundingClientRect().top);
  const padding = Math.max(0, block.height - heights.reduce((sum, height) => sum + height, 0));
  const parts: Block[] = [];
  let part = { node: element("div", "rate-group"), height: padding };
  children.forEach((child, index) => {
    if (part.height + heights[index] > room && part.node.lastElementChild?.classList.contains("rate-row")) {
      parts.push(part);
      part = { node: element("div", "rate-group"), height: padding };
    }
    part.node.append(child.cloneNode(true));
    part.height += heights[index];
  });
  parts.push(part);
  return parts;
}

function update() {
  const groups = rateGroups(prices.value);
  print.disabled = !groups.some(({ rows }) => rows.length);
  paper.hidden = print.disabled;
  status.textContent = "";
  if (print.disabled) {
    pages.replaceChildren();
    probe.replaceChildren();
    return;
  }

  previewScale(paper.clientWidth);
  paper.dataset.rateDesign = design.value;
  const blocks = groups.flatMap((group) => {
    const node = rateGroup(group);
    return group.title ? [node] : Array.from(node.querySelectorAll<HTMLElement>(".rate-row"));
  });

  let points = Number(size.value);
  let columnCount = 1;
  if (size.value === "fit") {
    const fits = (candidate: number, count: number) => {
      const layout = measure(blocks, count, candidate);
      return layout.blocks.every(({ height }) => height <= layout.room) &&
        columnsFor(layout.blocks, layout.room).length <= count;
    };
    const single = fitPoints(28, 9, (candidate) => fits(candidate, 1));
    points = single.points;
    if (points < 28) {
      const double = fitPoints(28, 9, (candidate) => fits(candidate, 2));
      if (double.fits && (!single.fits || double.points > points)) {
        points = double.points;
        columnCount = 2;
      }
    }
  }

  const layout = measure(blocks, columnCount, points);
  const packed = columnsFor(layout.blocks.flatMap((block) => splitOversized(block, layout.room)), layout.room);
  const preview = document.createDocumentFragment();
  for (let index = 0; index < packed.length; index += columnCount) {
    const { page, columns } = sheet(columnCount);
    columns.forEach((column, offset) => column.append(...(packed[index + offset] ?? [])));
    preview.append(page);
  }
  probe.replaceChildren();
  pages.replaceChildren(preview);
  const sheets = Math.ceil(packed.length / columnCount);
  status.textContent = `${sheets} A4 ${sheets === 1 ? "sheet" : "sheets"}`;
}

$("settings").addEventListener("input", update);
print.addEventListener("click", () => window.print());
update();
