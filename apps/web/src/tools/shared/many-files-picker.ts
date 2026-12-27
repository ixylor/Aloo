export interface PickedFile { file: File; path: string }

/** A folder reader may return several batches, even for a single folder. */
async function readEntry(entry: FileSystemEntry, found: PickedFile[], limit: number, signal: AbortSignal) {
  signal.throwIfAborted();
  if (entry.isFile) {
    const file = await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject));
    found.push({ file, path: entry.fullPath.replace(/^\//, "") });
  } else if (entry.isDirectory) {
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    while (found.length < limit) {
      const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
      if (!batch.length) break;
      for (const child of batch) {
        await readEntry(child, found, limit, signal);
        if (found.length >= limit) break;
      }
    }
  }
}

export function manyFilesPicker(onPick: (files: PickedFile[]) => void, limit = Infinity) {
  const input = document.querySelector<HTMLInputElement>("#images")!;
  const drop = document.querySelector<HTMLLabelElement>("#drop-image")!;
  const folder = document.querySelector<HTMLInputElement>("#choose-folder-input")!;
  const chooseFolder = document.querySelector<HTMLButtonElement>("#choose-folder")!;
  const status = document.querySelector<HTMLElement>("#file-picker-status")!;
  let reading: AbortController | undefined;

  function message(text: string) {
    status.textContent = text;
    status.hidden = !text;
  }

  function reset() {
    reading?.abort();
    reading = undefined;
    message("");
  }

  function select(files: FileList | null) {
    if (!files?.length) return;
    reset();
    const chosen: PickedFile[] = [];
    for (let index = 0; index < Math.min(files.length, limit); index++) {
      const file = files[index];
      chosen.push({ file, path: file.webkitRelativePath || file.name });
    }
    onPick(chosen);
  }

  for (const picker of [input, folder]) {
    picker.addEventListener("change", () => {
      select(picker.files);
      picker.value = "";
    });
  }
  chooseFolder.hidden = !("webkitdirectory" in folder);
  chooseFolder.addEventListener("click", () => folder.click());

  drop.addEventListener("dragover", (event) => {
    if (!event.dataTransfer?.types.includes("Files")) return;
    event.preventDefault();
    drop.dataset.drag = "";
  });
  drop.addEventListener("dragleave", () => { delete drop.dataset.drag; });
  drop.addEventListener("drop", async (event) => {
    delete drop.dataset.drag;
    const transfer = event.dataTransfer;
    if (!transfer?.types.includes("Files")) return;
    event.preventDefault();
    const entries = Array.from(transfer.items, (item) => item.webkitGetAsEntry?.() ?? null);
    if (!entries.some((entry) => entry?.isDirectory)) {
      select(transfer.files);
      return;
    }

    reset();
    const controller = new AbortController();
    reading = controller;
    message("Reading the folder…");
    try {
      const found: PickedFile[] = [];
      for (const entry of entries) {
        if (entry) await readEntry(entry, found, limit, controller.signal);
        if (found.length >= limit) break;
      }
      if (controller.signal.aborted) return;
      message(found.length ? "" : "The folder is empty.");
      if (found.length) onPick(found);
    } catch {
      if (!controller.signal.aborted) message("Could not read the folder. Try choosing the files instead.");
    } finally {
      if (reading === controller) reading = undefined;
    }
  });
  document.addEventListener("paste", (event) => {
    if (event.clipboardData?.files.length) select(event.clipboardData.files);
  });
  return reset;
}
