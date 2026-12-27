import type { Stamp, StampPicture } from "../../../../engines/pdfedit/js/pdfedit";
import { capHeight, isPlainText, num, pdfString, rgb, textWidth } from "./pdf-stamp";

export const maxSignMarks = 200;
export const maxSignBytes = 100 * 1024 * 1024;

type Size = { width: number; height: number };
type Area = Size & { x: number; y: number };
type Placement = Area & { page: number };
export type SignMark = Placement & (
  | { kind: "picture"; picture: number }
  | { kind: "text" | "date"; text: string; size: number; colour: string }
  | { kind: "tick" | "cross"; colour: string }
);

export function dateText(date = new Date()) {
  return [date.getDate(), date.getMonth() + 1, date.getFullYear()]
    .map((part, index) => String(part).padStart(index === 2 ? 4 : 2, "0")).join("/");
}

export function fittedBox(box: Area, size: Size): Area {
  const scale = Math.min(box.width / size.width, box.height / size.height);
  const width = size.width * scale;
  const height = size.height * scale;
  return { x: box.x + (box.width - width) / 2, y: box.y + (box.height - height) / 2, width, height };
}

export const signLines = {
  tick: [[[0.12, 0.55], [0.39, 0.81], [0.88, 0.19]]],
  cross: [[[0.18, 0.18], [0.82, 0.82]], [[0.82, 0.18], [0.18, 0.82]]],
};

export function signStamp(pageSizes: Size[], marks: SignMark[], pictures: StampPicture[]): Stamp {
  if (!marks.length) throw new Error("Add a mark first.");
  if (marks.length > maxSignMarks) throw new Error(`Use up to ${maxSignMarks} marks.`);
  const pages = new Map<number, string[]>();
  for (const mark of marks) {
    const page = Number.isInteger(mark.page) && pageSizes[mark.page];
    if (!page || ![mark.x, mark.y, mark.width, mark.height].every(Number.isFinite) ||
        mark.x < 0 || mark.y < 0 || mark.width <= 0 || mark.height <= 0 ||
        mark.x + mark.width > 1 + Number.EPSILON || mark.y + mark.height > 1 + Number.EPSILON) {
      throw new Error("Put the whole mark inside a page.");
    }
    const box = { x: mark.x * page.width, y: mark.y * page.height,
      width: mark.width * page.width, height: mark.height * page.height };
    let content: string;
    if (mark.kind === "picture") {
      const picture = Number.isInteger(mark.picture) && pictures[mark.picture];
      if (!picture || !(picture.width > 0 && picture.height > 0)) throw new Error("Choose a picture for this mark.");
      const { x, y, width, height } = fittedBox(box, picture);
      content = `${num(width)} 0 0 ${num(height)} ${num(x)} ${num(page.height - y - height)} cm /AllooP${mark.picture} Do`;
    } else if (mark.kind === "tick" || mark.kind === "cross") {
      const square = fittedBox(box, { width: 1, height: 1 });
      const lines = signLines[mark.kind].map((line) => line.map(([x, y], index) =>
        `${num(square.x + x * square.width)} ${num(page.height - square.y - y * square.height)} ${index ? "l" : "m"}`).join("\n"));
      content = `${rgb(mark.colour)} RG ${num(square.width * 0.09)} w 1 J 1 j\n${lines.join("\n")}\nS`;
    } else if (mark.kind === "text" || mark.kind === "date") {
      if (!isPlainText(mark.text) || !(mark.size > 0 && Number.isFinite(mark.size))) throw new Error("Choose words and a text size for this mark.");
      const size = Math.min(mark.size, box.height, box.width / Math.max(0.01, textWidth(mark.text, 1)));
      const x = box.x + (box.width - textWidth(mark.text, size)) / 2;
      const y = page.height - box.y - (box.height + size * capHeight) / 2;
      content = `BT /AllooF ${num(size)} Tf ${rgb(mark.colour)} rg ${num(x)} ${num(y)} Td ${pdfString(mark.text)} Tj ET`;
    } else {
      throw new Error("Choose a mark to put on the page.");
    }
    if (!pages.has(mark.page)) pages.set(mark.page, []);
    pages.get(mark.page)!.push(`q ${content} Q`);
  }
  return { pictures, pages: [...pages].sort(([first], [second]) => first - second)
    .map(([page, content]) => ({ page, content: content.join("\n") })) };
}
