import { rankTools } from "../../../../packages/tool-registry/src/search";
import { formatBytes } from "./format";
import { saveFile } from "./saved-data";
import { maxBytes as maxImageBytes } from "../tools/compress-image/types";

const search = document.querySelector<HTMLElement>("#tool-search")!;
const query = document.querySelector<HTMLInputElement>("#query")!;
const picker = document.querySelector<HTMLInputElement>("#home-file")!;
const matches = document.querySelector<HTMLUListElement>("#matches")!;
const details = document.querySelector<HTMLElement>("#file-details")!;
const status = document.querySelector<HTMLElement>("#search-status")!;
let file: File | undefined;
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

function accepts(inputs: string[], { name, type }: File) {
  const kind = type.startsWith("image/") || /\.(?:jpe?g|png|webp|gif|avif|bmp|svg|ico)$/i.test(name) ? "image"
    : /\.zip$/i.test(name) ? "zip" : /\.pdf$/i.test(name) ? "pdf" : "file";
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
  if (!file && !query.value.trim()) {
    matches.replaceChildren();
    matches.hidden = true;
    say("");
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
  const { index, soon } = tools;
  const chosen = file;
  const candidates = chosen ? index.filter((tool) => accepts(tool.inputs, chosen)) : index;
  const ranked = query.value.trim() ? rankTools(candidates, query.value) : file ? candidates : [];
  matches.replaceChildren(...ranked.map(({ name, route, description }) => {
    const item = document.createElement("li");
    const link = document.createElement("a");
    link.href = route;
    link.textContent = name;
    item.append(link, " — " + description);
    return item;
  }));
  matches.hidden = !ranked.length;
  const planned = !ranked.length && query.value.trim() ? rankTools(soon, query.value).slice(0, 4).map((tool) => tool.name) : [];
  say(planned.length ? `Coming soon: ${planned.join(", ")}. Not ready yet.`
    : !ranked.length && (query.value.trim() || file) ? "No matching tools." : "");
}

function selectFile(selected: File) {
  file = selected;
  query.value = "";
  const name = document.createElement("strong");
  name.textContent = file.name;
  const extension = /\.([a-z\d]{1,6})$/i.exec(file.name)?.[1];
  const type = extension ? `${extension.toUpperCase()} file` : file.type.startsWith("image/") ? "Image" : "File";
  details.replaceChildren(name, ` · ${type} · ${formatBytes(file.size)}`);
  details.hidden = false;
  render();
}

query.addEventListener("focus", () => void loadIndex().catch(() => {}));
query.addEventListener("input", render);
picker.addEventListener("change", () => {
  if (picker.files?.[0]) selectFile(picker.files[0]);
  picker.value = "";
});
search.addEventListener("dragover", (event) => {
  if (event.dataTransfer?.types.includes("Files")) event.preventDefault();
});
search.addEventListener("drop", (event) => {
  const selected = event.dataTransfer?.files[0];
  if (!selected) return;
  event.preventDefault();
  selectFile(selected);
});

search.querySelector("form")!.addEventListener("submit", async (event) => {
  event.preventDefault();
  await rendered;
  matches.querySelector("a")?.click();
});
// The file goes along to any tool that takes it, from the matches or from the lists below them.
document.querySelector("main")!.addEventListener("click", async (event) => {
  const link = (event.target as HTMLElement).closest("a");
  if (!link || !file || event.ctrlKey || event.metaKey || event.shiftKey) return;
  // Open card photos and PDFs for redaction directly in the tool to avoid storing them.
  if (link.pathname === "/id-card-print" || link.pathname === "/redact-pdf") return;
  event.preventDefault();
  try {
    const { index } = await loadIndex();
    const tool = index.find(({ route }) => route === link.pathname);
    if (!tool || !accepts(tool.inputs, file)) {
      location.assign(link.href);
      return;
    }
  } catch {
    // Without the list, pass the file on; the tool checks it anyway.
  }
  if (link.pathname === "/compress-image" && file.size > maxImageBytes) {
    say("This file is too large for Compress image (limit 25 MB).");
    return;
  }
  try {
    await saveFile(link.pathname, file);
    location.assign(link.href);
  } catch {
    say("Could not pass the file to the tool. Open the tool and add the file there.");
  }
});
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
