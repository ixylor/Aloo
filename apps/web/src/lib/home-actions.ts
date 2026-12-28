import icons from "../components/tool-icons.svg?url";
import { formatBytes } from "./format";
import { saveFile } from "./saved-data";
import { maxBytes as maxImageBytes } from "../tools/compress-image/types";

const search = document.querySelector<HTMLElement>("#tool-search")!;
const query = document.querySelector<HTMLInputElement>("#query")!;
const picker = document.querySelector<HTMLInputElement>("#home-file")!;
const matches = document.querySelector<HTMLUListElement>("#matches")!;
const details = document.querySelector<HTMLElement>("#file-details")!;
const remove = details.querySelector("button")!;
const fileName = details.querySelector("span")!;
const question = document.querySelector<HTMLElement>("#choice-title")!;
const more = document.querySelector<HTMLButtonElement>("#more-tools")!;
const go = search.querySelector<HTMLButtonElement>(".go")!;
const status = document.querySelector<HTMLElement>("#search-status")!;
const order: Record<string, string[]> = {
  image: ["photo-for-forms", "compress-image", "images-to-pdf", "resize-image", "convert-image", "remove-background"],
  pdf: ["compress-pdf", "merge-pdf", "unlock-pdf", "pdf-to-word", "split-pdf", "sign-pdf"],
};
const opensEmpty = (id: string) => id === "id-card-print" || id === "redact-pdf";
type Tool = (typeof import("./home-index"))["index"][number];
let file: File | undefined;
let expanded = false;
let loading: Promise<typeof import("./home-index")> | undefined;
let revision = 0;
const rows = new Map<string, HTMLLIElement>();
const hint = query.placeholder;
let rendered = Promise.resolve();

// The box glides to its new height whenever something in it comes, goes or changes.
const resized = new ResizeObserver((entries) => {
  for (const { target, borderBoxSize } of entries) target.parentElement!.style.height = `${borderBoxSize[0].blockSize}px`;
});
for (const part of search.querySelectorAll(".grow > *")) resized.observe(part);

// The words to search are fetched on first use, so the homepage stays small as tools are added.
function loadIndex() {
  loading ??= import("./home-index").catch((error) => {
    loading = undefined;
    throw error;
  });
  return loading;
}

/** Loads the words early. A failure is said when someone searches, not before. */
export function getReady() {
  loadIndex().catch(() => {});
}

/** The added photo itself, small, or the sign of a PDF or another file. */
async function showPicture(chosen: File, kind: string) {
  let picture: Element = iconOf(kind === "image" ? "i-images" : kind === "pdf" ? "i-pdf" : "i-files", kind === "image" ? "images" : kind === "pdf" ? "pdf" : "files");
  if (kind === "image") {
    try {
      const bitmap = await createImageBitmap(chosen, { resizeHeight: 224, resizeQuality: "medium" });
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      canvas.getContext("2d")!.drawImage(bitmap, 0, 0);
      bitmap.close();
      picture = canvas;
    } catch { /* A photo this browser can't show keeps the sign. */ }
  }
  if (file !== chosen) return;
  details.querySelector("canvas, .ico")?.remove();
  details.prepend(picture);
}

function iconOf(id: string, category: string) {
  const box = document.createElement("span");
  box.className = "ico";
  box.dataset.cat = category;
  box.innerHTML = '<svg class="i" aria-hidden="true"><use></use></svg>';
  box.querySelector("use")!.setAttribute("href", icons + "#" + id);
  return box;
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

/** One line for a tool. It is kept, so a line that stays while someone types is never drawn again. */
function rowOf({ id, name, route, description, category }: Tool) {
  let item = rows.get(id);
  if (!item) {
    item = document.createElement("li");
    const link = document.createElement("a");
    const words = document.createElement("span");
    link.href = route;
    link.className = "row";
    link.dataset.cat = category;
    words.append(name, document.createElement("small"));
    link.append(iconOf(id, category), words);
    item.append(link);
    rows.set(id, item);
  }
  item.querySelector("small")!.textContent = file && opensEmpty(id) ? "Opens without the file. It is never stored." : description;
  return item;
}

function render() {
  rendered = showMatches();
}

async function showMatches() {
  const current = ++revision;
  const typed = query.value.trim();
  const chosen = file;
  if (!chosen && !typed) {
    question.hidden = matches.hidden = more.hidden = true;
    go.classList.remove("ready");
    say("");
    return;
  }
  // What is shown stays until the new answer is ready, so the list is never empty in between.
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
  visible.map(rowOf).forEach((item, position) => {
    if (matches.children[position] !== item) matches.insertBefore(item, matches.children[position] ?? null);
  });
  while (matches.children.length > visible.length) matches.lastElementChild!.remove();
  question.hidden = !chosen || !!typed || !visible.length;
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
  query.placeholder = "What to do with it?";
  const size = document.createElement("small");
  size.textContent = formatBytes(file.size);
  fileName.replaceChildren(file.name, size);
  remove.setAttribute("aria-label", `Remove ${file.name}`);
  details.hidden = false;
  const kind = fileKind(file);
  void showPicture(selected, kind);
  question.textContent = `What do you want to do with this ${kind === "image" ? "photo" : kind === "pdf" ? "PDF" : "file"}?`;
  render();
  // On a phone this would bring up the keyboard over the suggestions.
  if (matchMedia("(pointer: fine)").matches) query.focus();
}

export function searchTools() {
  expanded = false;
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
  query.placeholder = hint;
  details.querySelector("canvas, .ico")?.remove();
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
