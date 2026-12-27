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

/** Wires up the drop area from ImageDrop: choosing, dropping, and pasting files.
 * Pasted files are kept only when `accept` returns true (images by default). */
export function listenForImages(
  add: (files: FileList | File[]) => void,
  accept = (file: File) => file.type.startsWith("image/"),
) {
  const receive = (files: FileList | File[]) => {
    if (document.querySelector(".file-work")) {
      document.dispatchEvent(new CustomEvent("alloo:file-selection", { detail: { files: Array.from(files) } }));
    }
    add(files);
  };
  const picker = document.querySelector<HTMLInputElement>("#images")!;
  const drop = document.querySelector<HTMLElement>("#drop-image")!;
  picker.addEventListener("change", () => {
    if (picker.files?.length) receive(picker.files);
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
      receive(event.dataTransfer.files);
    }
  });
  document.addEventListener("paste", (event) => {
    const pasted = Array.from(event.clipboardData?.files ?? []).filter(accept);
    if (!pasted.length) return;
    event.preventDefault();
    receive(pasted);
  });
}
