export function imageWorker() {
  let current: Worker | undefined;
  function stop() {
    current?.terminate();
    current = undefined;
  }
  return {
    get current() { return current; },
    stop,
    start() {
      if (!current) {
        current = new Worker(new URL("../../workers/compress-image.ts", import.meta.url), { type: "module" });
        current.addEventListener("error", stop, { once: true });
        current.addEventListener("messageerror", stop, { once: true });
      }
      return current;
    },
  };
}

export function listenForImages(add: (files: FileList | File[]) => void) {
  const picker = document.querySelector<HTMLInputElement>("#images")!;
  const drop = document.querySelector<HTMLElement>("#drop-image")!;
  picker.addEventListener("change", () => {
    if (picker.files?.length) add(picker.files);
    picker.value = "";
  });
  drop.addEventListener("dragover", (event) => {
    if (!event.dataTransfer?.types.includes("Files")) return;
    event.preventDefault();
    drop.dataset.drag = "";
  });
  drop.addEventListener("dragleave", () => { delete drop.dataset.drag; });
  drop.addEventListener("drop", (event) => {
    delete drop.dataset.drag;
    if (event.dataTransfer?.files.length) {
      event.preventDefault();
      add(event.dataTransfer.files);
    }
  });
  document.addEventListener("paste", (event) => {
    const pasted = Array.from(event.clipboardData?.files ?? []).filter((file) => file.type.startsWith("image/"));
    if (!pasted.length) return;
    event.preventDefault();
    add(pasted);
  });
}
