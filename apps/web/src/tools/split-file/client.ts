import { setAction } from "../shared/file-steps";
import { outputFiles } from "../shared/output-file";
import { takeFile } from "../../lib/saved-data";
import { formatBytes, parseSize } from "../../lib/format";
import { splitByCount, splitBySize, type Part } from "../../lib/split-file";
import { listenForImages } from "../shared/image-client";

const chosen = document.querySelector<HTMLElement>("#split-file-name")!;
const sizeInput = document.querySelector<HTMLInputElement>("#part-size")!;
const countInput = document.querySelector<HTMLInputElement>("#part-count")!;
const status = document.querySelector<HTMLElement>("#split-status")!;
const results = document.querySelector<HTMLElement>("#split-results")!;
const joinWindows = document.querySelector<HTMLElement>("#join-windows")!;
const joinUnix = document.querySelector<HTMLElement>("#join-unix")!;

let file: File | undefined;
let links: string[] = [];
/** Which box was filled in last decides how the file is split. */
let by: "size" | "count" = "size";
let saving = 0;

function element<K extends keyof HTMLElementTagNameMap>(tag: K, text = "") {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

function clearLinks() {
  saving++;
  for (const url of links) URL.revokeObjectURL(url);
  links = [];
}

const quote = (name: string) => (/[\s&()^%!'"]/.test(name) ? `"${name}"` : name);

function showJoinNote(name: string, parts: Part[]) {
  joinWindows.textContent = parts.length <= 5
    ? `copy /b ${parts.map((part) => quote(part.name)).join("+")} ${quote(name)}`
    : `copy /b ${quote(name + ".*")} ${quote(name)}`;
  joinUnix.textContent = `cat ${quote(name)}.[0-9]* > ${quote(name)}`;
}

/** Clicks each part's link in turn; browsers may ask once whether the site may save several files. */
async function saveAll(anchors: HTMLAnchorElement[], button: HTMLButtonElement) {
  const run = ++saving;
  button.disabled = true;
  for (const [index, anchor] of anchors.entries()) {
    if (run !== saving) return;
    button.textContent = `Saving part ${index + 1} of ${anchors.length}…`;
    anchor.click();
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  if (run !== saving) return;
  button.disabled = false;
  button.textContent = "Download all again";
}

function plan() {
  setAction();
  clearLinks();
  results.hidden = true;
  results.replaceChildren();
  status.textContent = "";
  if (!file) {
    if (sizeInput.value || countInput.value) status.textContent = "Now choose the file to split.";
    return;
  }
  const sizeText = sizeInput.value.trim();
  const countText = countInput.value.trim();
  if (!sizeText && !countText) {
    status.textContent = "Type a part size or a number of parts.";
    return;
  }
  const result = by === "count" && countText
    ? splitByCount(file.name, file.size, Number(countText))
    : sizeText
      ? splitBySize(file.name, file.size, parseSize(sizeText))
      : splitByCount(file.name, file.size, Number(countText));
  if ("problem" in result) {
    status.textContent = result.problem;
    return;
  }
  const source = file;
  setAction(() => split(source, result.parts));
}

function split(file: File, parts: Part[]) {
  clearLinks();
  const row = element("article");
  row.className = "result";
  row.dataset.state = "done";
  const headline = element("p");
  headline.append(element("strong", `${parts.length} parts of ${file.name}`));
  const list = element("ol");
  const anchors = parts.map((part) => {
    // A slice of the chosen file: the browser reads these bytes from disk when saving.
    const blob = file.slice(part.start, part.end, "application/octet-stream");
    const url = URL.createObjectURL(blob);
    links.push(url);
    const anchor = element("a", `Download ${part.name}`);
    anchor.className = "download";
    anchor.href = url;
    anchor.download = part.name;
    outputFiles.set(anchor, blob);
    const item = element("li");
    item.append(anchor, element("small", formatBytes(part.end - part.start)));
    list.append(item);
    return anchor;
  });
  const all = element("button", "Download all");
  all.type = "button";
  all.addEventListener("click", () => void saveAll(anchors, all));
  row.append(headline, list, all);
  results.replaceChildren(row);
  results.hidden = false;
  showJoinNote(file.name, parts);
}

function choose(picked: File) {
  file = picked;
  chosen.textContent = `${picked.name} · ${formatBytes(picked.size)}`;
  chosen.hidden = false;
  plan();
}

sizeInput.addEventListener("input", () => {
  by = "size";
  if (sizeInput.value) countInput.value = "";
  plan();
});
countInput.addEventListener("input", () => {
  by = "count";
  if (countInput.value) sizeInput.value = "";
  plan();
});
listenForImages((files) => { if (files[0]) choose(files[0]); }, () => true);
takeFile("/split-file").then((handed) => {
  if (handed && !file) choose(handed);
}).catch(() => {
  if (!file) status.textContent = "Could not check for a file from the homepage. You can add it here.";
});
window.addEventListener("pagehide", (event) => {
  if (!event.persisted) clearLinks();
});
