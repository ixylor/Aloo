import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { sameFiles } from "../../lib/many-files";
import type { HashReply, HashRequest } from "../../workers/checksum";
import { manyFilesPicker, type PickedFile } from "../shared/many-files-picker";

const result = document.querySelector<HTMLElement>("#duplicate-result")!;
const status = document.querySelector<HTMLElement>("#duplicate-status")!;
const progress = document.querySelector<HTMLProgressElement>("#duplicate-progress")!;
const groupsList = document.querySelector<HTMLOListElement>("#duplicate-groups")!;
const copy = document.querySelector<HTMLButtonElement>("#copy-duplicates")!;
const cancel = document.querySelector<HTMLButtonElement>("#cancel-duplicates")!;
const clear = document.querySelector<HTMLButtonElement>("#clear-duplicates")!;
const copyStatus = document.querySelector<HTMLElement>("#duplicate-copy-status")!;
const date = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });

type FileDetails = PickedFile & { size: number; time: number };
let active: AbortController | undefined;
let copiedText = "";

function sizeLabel(bytes: number) {
  const units = ["B", "KB", "MB", "GB", "TB", "PB"];
  let unit = 0;
  while (bytes >= 1000 && unit < units.length - 1) {
    bytes /= 1000;
    unit++;
  }
  return number.format(bytes) + " " + units[unit];
}

function reset() {
  active?.abort();
  active = undefined;
  copiedText = "";
  groupsList.replaceChildren();
  result.hidden = groupsList.hidden = copy.hidden = copyStatus.hidden = true;
  cancel.hidden = clear.hidden = progress.hidden = true;
  delete result.dataset.state;
}

function showGroups(groups: FileDetails[][]) {
  const summary = groups.length === 1 ? "1 group of duplicates" : groups.length + " groups of duplicates";
  const extraBytes = groups.reduce((sum, group) => sum + group[0].size * (group.length - 1), 0);
  status.textContent = groups.length ? summary + ". Extra copies take up " + sizeLabel(extraBytes) + "." : "No duplicates";
  result.dataset.state = "done";
  if (!groups.length) return;

  const text = [status.textContent];
  const rows = document.createDocumentFragment();
  for (const [index, group] of groups.entries()) {
    const row = document.createElement("li");
    const title = document.createElement("strong");
    title.textContent = group.length + " matching files";
    text.push("", "Group " + (index + 1) + " · " + title.textContent);
    const files = document.createElement("ul");
    for (const [position, { file, path, size, time }] of group.entries()) {
      const item = document.createElement("li");
      const folder = path.slice(0, path.lastIndexOf("/") + 1);
      const details = [file.name, ...(folder ? [folder] : []), sizeLabel(size), date.format(time)];
      if (position === 0) details.push("Oldest");
      item.textContent = details.join(" · ");
      text.push(item.textContent);
      files.append(item);
    }
    row.append(title, files);
    rows.append(row);
  }
  groupsList.replaceChildren(rows);
  groupsList.hidden = copy.hidden = false;
  copiedText = text.join("\n");
}

async function checkFiles(picked: PickedFile[]) {
  reset();
  const controller = new AbortController();
  active = controller;
  result.hidden = progress.hidden = cancel.hidden = false;
  progress.removeAttribute("value");
  status.textContent = "Looking for duplicates…";
  let worker: Worker | undefined;
  try {
    const files = picked.map((item) => ({ ...item, size: item.file.size, time: item.file.lastModified }));
    const groups = await sameFiles(files, async ({ file }, { checkedBytes, totalBytes }) => {
      controller.signal.throwIfAborted();
      worker ??= new Worker(new URL("../../workers/checksum.ts", import.meta.url), { type: "module" });
      progress.value = checkedBytes / totalBytes;
      const reply = await runTask<HashReply>(worker, "hash", { file, algorithms: ["sha256"] } satisfies HashRequest, {
        signal: controller.signal,
        onProgress(value) { progress.value = (checkedBytes + value * file.size) / totalBytes; },
      });
      if (!reply.results.sha256) throw new Error("Missing file check");
      return reply.results.sha256;
    });
    controller.signal.throwIfAborted();
    showGroups(groups);
  } catch {
    if (controller.signal.aborted) return;
    status.textContent = "Could not check all the files. Choose the files again to retry.";
    result.dataset.state = "error";
  } finally {
    worker?.terminate();
    if (active === controller) {
      active = undefined;
      progress.hidden = cancel.hidden = true;
      clear.hidden = false;
    }
  }
}

const resetPicker = manyFilesPicker((files) => void checkFiles(files));
cancel.addEventListener("click", () => {
  resetPicker();
  reset();
  status.textContent = "Check cancelled.";
  result.hidden = clear.hidden = false;
});
clear.addEventListener("click", () => {
  resetPicker();
  reset();
  document.querySelector<HTMLInputElement>("#images")!.focus();
});
copy.addEventListener("click", async () => {
  const text = copiedText;
  let message = "List copied.";
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    message = "Could not copy the list. You can select and copy it from the page.";
  }
  if (text !== copiedText) return;
  copyStatus.textContent = message;
  copyStatus.hidden = false;
});
window.addEventListener("pagehide", (event) => {
  if (!event.persisted) reset();
});
