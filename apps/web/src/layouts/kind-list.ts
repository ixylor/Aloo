import { index, soon } from "../lib/home-index";

export function findKind(id: string) {
  return index.find((tool) => tool.id === id)?.category;
}

export function kindList(cat: string) {
  const line = document.querySelector<HTMLTemplateElement>("#tool-line")!.content;
  const current = document.querySelector<HTMLElement>("#usage")!.dataset.current;
  const list = document.createElement("ul");
  list.className = "list";
  for (const tool of [...index, ...soon]) {
    if (tool.category !== cat) continue;
    const item = line.cloneNode(true) as DocumentFragment;
    const row = item.firstElementChild as HTMLElement;
    if (tool.status === "soon") {
      row.className = "soon";
      row.textContent = tool.name + " (soon)";
    } else {
      Object.assign(row.dataset, { id: tool.id, name: tool.name, cat });
      const anchor = row.querySelector("a")!;
      anchor.href = tool.route;
      anchor.textContent = tool.name;
      if (current === tool.id) anchor.setAttribute("aria-current", "page");
    }
    list.append(item);
  }
  return list;
}
