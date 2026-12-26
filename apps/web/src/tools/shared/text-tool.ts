import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { decodeText } from "../../lib/text";
import { formatBytes } from "../../lib/format";

/** Text longer than this (in characters, all boxes together) is worked on in a worker. */
export const workerLimit = 2_000_000;
/** Text longer than this waits for a short pause in typing before it is worked on. */
const debounceLimit = 50_000;
export const maxFileBytes = 25 * 1024 * 1024;

export interface TextToolSetup<S, R> {
  /** Pure work; also runs in the tool's worker for big text. */
  compute(texts: string[], settings: S): R;
  settings?(): S;
  worker(): Worker;
  /** Shows a result and returns the text that Copy and Download use. */
  render(result: R): string;
  /** Called when the text is cleared or a new result is being made. */
  reset?(): void;
  /** Called with the message when compute fails, after it is shown. */
  failed?(message: string): void;
  /** Whether the work is slow enough for the worker even below workerLimit. */
  heavy?(texts: string[]): boolean;
  /** Download name without the extension, like "formatted". */
  fileName: string;
}

const types = { txt: "text/plain", json: "application/json", csv: "text/csv" } as const;

export async function readTextFile(file: File) {
  if (file.size > maxFileBytes) throw new Error(`${file.name} is bigger than 25 MB. Open a smaller text file.`);
  const read = decodeText(new Uint8Array(await file.arrayBuffer()));
  if (read.binary) throw new Error(`${file.name} doesn't look like a text file.`);
  return read;
}

export function textTool<S, R>(setup: TextToolSetup<S, R>) {
  const root = document.querySelector<HTMLElement>(".text-tool")!;
  const inputs = [...root.querySelectorAll<HTMLTextAreaElement>(".text-input")];
  const output = root.querySelector<HTMLTextAreaElement>("#text-output");
  const note = root.querySelector<HTMLElement>("#text-note")!;
  const error = root.querySelector<HTMLElement>("#text-error")!;
  const copy = root.querySelector<HTMLButtonElement>("#text-copy")!;
  const type = (root.dataset.type ?? "txt") as keyof typeof types;
  let result = "";
  let opened = "";
  let generation = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let worker: Worker | undefined;
  let running: AbortController | undefined;

  function stopWorker() {
    running?.abort();
    running = undefined;
    worker?.terminate();
    worker = undefined;
  }

  /** Runs a task in the worker, stopping one that is still running. */
  async function inWorker<T>(task: string, payload: unknown): Promise<T> {
    if (running) stopWorker();
    worker ??= setup.worker();
    const controller = new AbortController();
    running = controller;
    try {
      return await runTask<T>(worker, task, payload, { signal: controller.signal });
    } finally {
      if (running === controller) running = undefined;
    }
  }

  function setResult(text: string) {
    result = text;
    if (output) output.value = text;
  }

  function clearError() {
    error.textContent = "";
    for (const input of inputs) input.removeAttribute("aria-invalid");
  }

  function showError(message: string) {
    setResult("");
    error.textContent = message;
    inputs[0].setAttribute("aria-invalid", "true");
    setup.failed?.(message);
  }

  async function update() {
    clearTimeout(timer);
    const id = ++generation;
    const texts = inputs.map((input) => input.value);
    if (texts.every((text) => !text)) {
      if (running) stopWorker();
      if (note.dataset.busy !== undefined) note.textContent = "";
      clearError();
      setResult("");
      setup.reset?.();
      return;
    }
    const settings = setup.settings?.() as S;
    const size = texts.reduce((sum, text) => sum + text.length, 0);
    try {
      let value: R;
      if (size > workerLimit || setup.heavy?.(texts)) {
        note.dataset.busy = "";
        note.textContent = "Working on a big text…";
        value = await inWorker<R>("run", { texts, settings });
        if (id === generation) {
          note.textContent = "";
          delete note.dataset.busy;
        }
      } else {
        if (running) stopWorker();
        value = setup.compute(texts, settings);
      }
      if (id !== generation) return;
      clearError();
      setup.reset?.();
      setResult(setup.render(value));
    } catch (failure) {
      if (id !== generation) return;
      if (note.dataset.busy !== undefined) {
        note.textContent = "";
        delete note.dataset.busy;
      }
      setup.reset?.();
      showError(failure instanceof Error ? failure.message : String(failure));
    }
  }

  function schedule() {
    clearTimeout(timer);
    const size = inputs.reduce((sum, input) => sum + input.value.length, 0);
    if (size > debounceLimit) timer = setTimeout(update, 120);
    else void update();
  }

  async function open(file: File, input: HTMLTextAreaElement) {
    note.textContent = `Opening ${file.name}…`;
    try {
      const read = await readTextFile(file);
      input.value = read.text;
      opened = file.name.replace(/\.[^.]*$/, "");
      note.textContent = `Opened ${file.name} (${formatBytes(file.size)}).` + (read.note ? " " + read.note : "");
      void update();
    } catch (failure) {
      note.textContent = failure instanceof Error ? failure.message : "Could not read this file.";
    }
  }

  inputs.forEach((input, index) => {
    const box = input.closest<HTMLElement>(".text-box")!;
    const picker = inputs.length > 1 ? box.querySelector<HTMLInputElement>(".text-file")! : root.querySelector<HTMLInputElement>(".text-file")!;
    input.addEventListener("input", schedule);
    picker.addEventListener("change", () => {
      if (picker.files?.[0]) void open(picker.files[0], input);
      picker.value = "";
    });
    box.addEventListener("dragover", (event) => {
      if (!event.dataTransfer?.types.includes("Files")) return;
      event.preventDefault();
      box.dataset.drag = "";
    });
    box.addEventListener("dragleave", () => { delete box.dataset.drag; });
    box.addEventListener("drop", (event) => {
      delete box.dataset.drag;
      const file = event.dataTransfer?.files[0];
      if (!file) return;
      event.preventDefault();
      void open(file, inputs[index]);
    });
  });

  root.querySelector("#text-clear")!.addEventListener("click", () => {
    for (const input of inputs) input.value = "";
    opened = "";
    note.textContent = "";
    delete note.dataset.busy;
    void update();
    inputs[0].focus();
  });

  copy.addEventListener("click", async () => {
    if (!result) {
      note.textContent = "There is nothing to copy yet.";
      return;
    }
    try {
      await navigator.clipboard.writeText(result);
      copy.textContent = "Copied";
    } catch {
      if (output) {
        output.select();
        copy.textContent = document.execCommand("copy") ? "Copied" : "Press Ctrl+C to copy";
      } else copy.textContent = "Could not copy";
    }
    setTimeout(() => { copy.textContent = "Copy result"; }, 2000);
  });

  root.querySelector("#text-download")!.addEventListener("click", () => {
    if (!result) {
      note.textContent = "There is nothing to download yet.";
      return;
    }
    // A byte order mark helps spreadsheet apps read non-English letters in CSV files.
    const blob = new Blob([type === "csv" ? "\uFEFF" : "", result], { type: `${types[type]};charset=utf-8` });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `${opened ? opened + "-" : ""}${setup.fileName}.${type}`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
  });

  window.addEventListener("pagehide", (event) => {
    if (!event.persisted) stopWorker();
  });

  // Browsers may put back the text after going back to the page.
  if (inputs.some((input) => input.value)) void update();

  return { inputs, note, update, inWorker, setResult, showError, clearError };
}
