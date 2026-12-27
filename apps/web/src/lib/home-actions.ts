import { formatBytes } from "./format";
import { saveFile } from "./saved-data";
import { maxBytes as maxImageBytes } from "../tools/compress-image/types";

const search = document.querySelector<HTMLElement>("#tool-search")!;
const query = document.querySelector<HTMLInputElement>("#query")!;
const picker = document.querySelector<HTMLInputElement>("#home-file")!;
const matches = document.querySelector<HTMLUListElement>("#matches")!;
const details = document.querySelector<HTMLElement>("#file-details")!;
const remove = details.querySelector("button")!;
const question = document.querySelector<HTMLElement>("#choice-title")!;
const more = document.querySelector<HTMLButtonElement>("#more-tools")!;
const go = search.querySelector<HTMLButtonElement>(".go")!;
const status = document.querySelector<HTMLElement>("#search-status")!;
const order: Record<string, string[]> = {
  image: ["photo-for-forms", "compress-image", "images-to-pdf", "resize-image", "convert-image", "remove-background"],
  pdf: ["compress-pdf", "merge-pdf", "unlock-pdf", "pdf-to-word", "split-pdf", "protect-pdf"],
};
const opensEmpty = (id: string) => id === "id-card-print" || id === "redact-pdf";
let file: File | undefined;
let expanded = false;
let loading: Promise<typeof import("./home-index")> | undefined;
let revision = 0;
let rendered = Promise.resolve();

// The words to search are fetched on first use, so the homepage stays small as tools are added.
function loadIndex() {
  loading ??= import("./home-index").catch((error) => {
    loading = undefined;
    throw error;
  });
  return loading;
}

function fileKind({ name, type }: File) {
  if (type.startsWith("image/") || /\.(?:jpe?g|png|webp|gif|avif|bmp|svg|ico)$/i.test(name)) return "image";
  if (type === "application/pdf" || /\.pdf$/i.test(name)) return "pdf";
  return /\.zip$/i.test(name) ? "zip" : "file";
}

function accepts(inputs: string[], kind: string) {
  return inputs.includes(kind) || inputs.includes("file");
}

function say(message: string) {
  status.hidden = !message;
  status.textContent = message;
}

function render() {
  rendered = showMatches();
}

async function showMatches() {
  const current = ++revision;
  const typed = query.value.trim();
  const chosen = file;
  question.hidden = !chosen || !!typed;
  go.classList.remove("ready");
  say("");
  if (!chosen && !typed) {
    matches.hidden = more.hidden = true;
    return;
  }
  let tools: Awaited<ReturnType<typeof loadIndex>>;
  try {
    tools = await loadIndex();
  } catch {
    if (current === revision) say("Search could not load. Check your connection, or pick a tool from the list below.");
    return;
  }
  if (current !== revision) return;
  const { index, searchIndex, plannedMatches } = tools;
  const kind = chosen ? fileKind(chosen) : "";
  const candidates = chosen ? index.filter((tool) => accepts(tool.inputs, kind)) : index;
  const preferred = order[kind];
  const priority = (id: string) => {
    const position = preferred?.indexOf(id) ?? -1;
    return position < 0 ? Infinity : position;
  };
  const planned = typed ? plannedMatches(typed) : [];
  const ranked = typed ? searchIndex(typed, candidates) : candidates.sort((a, b) =>
    (preferred ? priority(a.id) - priority(b.id) : Number(b.popular) - Number(a.popular)));
  const hasMore = !!chosen && !typed && ranked.length > 6;
  const visible = hasMore && !expanded ? ranked.slice(0, 6) : ranked;
  const fileLabel = chosen && `${chosen.name}, ${formatBytes(chosen.size)}`;
  matches.replaceChildren(...visible.map(({ id, name, route, description, category }, position) => {
    const item = document.createElement("li");
    const link = document.createElement("a");
    const words = document.createElement("span");
    const note = document.createElement("small");
    const arrow = go.querySelector("svg")!.cloneNode(true);
    link.href = route;
    link.className = position < (chosen ? 2 : 1) ? "row top" : "row";
    link.dataset.cat = category;
    note.textContent = chosen
      ? opensEmpty(id) ? "Opens without the file. It is never stored." : "Takes " + fileLabel
      : description;
    words.append(name, note);
    link.append(words, arrow);
    item.append(link);
    return item;
  }));
  matches.hidden = !visible.length;
  more.hidden = !hasMore;
  more.textContent = expanded ? "Fewer tools" : "More tools";
  more.setAttribute("aria-expanded", String(expanded));
  go.classList.toggle("ready", !!visible.length);
  say(!visible.length && planned.length ? `Coming soon: ${planned.join(", ")}. Not ready yet.`
    : !visible.length ? "Nothing found. Try fewer words, such as “photo size” or “join PDF”." : "");
}

export function selectFile(selected: File) {
  file = selected;
  expanded = false;
  query.value = "";
  details.querySelector("span")!.replaceChildren(file.name, ` · ${formatBytes(file.size)}`);
  remove.setAttribute("aria-label", `Remove ${file.name}`);
  details.hidden = false;
  const kind = fileKind(file);
  question.textContent = `What do you want to do with this ${kind === "image" ? "photo" : kind === "pdf" ? "PDF" : "file"}?`;
  render();
}

export function searchTools() {
  expanded = false;
  matches.hidden = more.hidden = true;
  render();
}

more.addEventListener("click", async () => {
  expanded = !expanded;
  render();
  await rendered;
  if (expanded) matches.querySelectorAll("a")[6]?.focus();
});
export function removeFile() {
  file = undefined;
  details.hidden = true;
  picker.focus();
  render();
}

export async function openFirst() {
  await rendered;
  if (!matches.hidden) matches.querySelector("a")?.click();
}

export async function openWithFile(link: HTMLAnchorElement, chosen: File) {
  if (opensEmpty(link.pathname.slice(1))) {
    location.assign(link.href);
    return;
  }
  try {
    const { index } = await loadIndex();
    const tool = index.find(({ route }) => route === link.pathname);
    if (!tool || !accepts(tool.inputs, fileKind(chosen))) {
      location.assign(link.href);
      return;
    }
  } catch {
    location.assign(link.href);
    return;
  }
  if (link.pathname === "/compress-image" && chosen.size > maxImageBytes) {
    say("This file is too large for Compress image (limit 25 MB).");
    return;
  }
  try {
    await saveFile(link.pathname, chosen);
    location.assign(link.href);
  } catch {
    say("Could not pass the file to the tool. Open the tool and add the file there.");
  }
}
search.addEventListener("keydown", (event) => {
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
  const links = [...matches.querySelectorAll("a")];
  if (!links.length) return;
  const active = links.findIndex((link) => link === document.activeElement);
  if (document.activeElement !== query && active < 0) return;
  event.preventDefault();
  const next = active < 0 ? (event.key === "ArrowDown" ? 0 : links.length - 1)
    : active + (event.key === "ArrowDown" ? 1 : -1);
  (links[next] ?? query).focus();
});
