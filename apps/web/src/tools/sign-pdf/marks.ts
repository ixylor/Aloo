// How a mark looks on the page. Loaded with the first PDF.
import { fittedBox, signLines, type SignMark } from "../../lib/pdf-sign";
import { capHeight, isPlainText, textWidth } from "../../lib/pdf-stamp";

type Size = { width: number; height: number };
const svg = <K extends keyof SVGElementTagNameMap>(tag: K) => document.createElementNS("http://www.w3.org/2000/svg", tag);
const attributes = (node: SVGElement, values: Record<string, string | number>) => {
  for (const [name, value] of Object.entries(values)) node.setAttribute(name, String(value));
};
const measure = document.createElement("canvas").getContext("2d");

export function drawMark(box: Exclude<SignMark, { kind: "picture" }>, page: Size, canvas: Size) {
  const width = box.width / canvas.width * page.width;
  const height = box.height / canvas.height * page.height;
  const art = svg("svg");
  attributes(art, { viewBox: `0 0 ${width} ${height}`, "aria-hidden": "true" });
  if (box.kind === "text" || box.kind === "date") {
    const text = svg("text");
    const plain = isPlainText(box.text);
    const family = plain ? "Helvetica, Arial, sans-serif" : 'system-ui, "Segoe UI", "Nirmala UI", "Noto Sans Devanagari", sans-serif';
    if (measure) measure.font = `100px ${family}`;
    const across = plain ? textWidth(box.text, 1) : (measure?.measureText(box.text).width ?? 100) / 100;
    const font = Math.min(box.size, height, width / Math.max(0.01, across));
    attributes(text, { x: width / 2, y: (height + font * capHeight) / 2, "text-anchor": "middle",
      "font-family": family, "font-size": font, fill: box.colour });
    text.textContent = box.text;
    art.append(text);
  } else {
    const square = fittedBox({ x: 0, y: 0, width, height }, { width: 1, height: 1 });
    for (const line of signLines[box.kind]) {
      const path = svg("polyline");
      attributes(path, { points: line.map(([x, y]) => `${square.x + x * square.width},${square.y + y * square.height}`).join(" "),
        fill: "none", stroke: box.colour, "stroke-width": square.width * 0.09, "stroke-linecap": "round", "stroke-linejoin": "round" });
      art.append(path);
    }
  }
  return art;
}
