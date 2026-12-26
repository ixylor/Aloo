import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { takeFile } from "../../lib/saved-data";
import { formatBytes } from "../../lib/format";
import { listenForImages } from "./image-client";
import type { LockReply, LockRequest } from "../../workers/lock-file";

interface LockToolOptions {
  task: "lock" | "unlock";
  route: string;
  /** Returns a problem to show instead of starting, or nothing when ready. */
  check(): string | undefined;
  /** Past tense shown on a finished file: "locked" or "unlocked". */
  done: string;
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, text = "") {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

/** Wires up the shared parts of the Lock and Unlock pages. Passwords are read from the field when needed and never stored. */
export function lockTool({ task, route, check, done }: LockToolOptions) {
  const list = document.querySelector<HTMLUListElement>("#lock-files")!;
  const password = document.querySelector<HTMLInputElement>("#lock-password")!;
  const show = document.querySelector<HTMLInputElement>("#lock-show")!;
  const run = document.querySelector<HTMLButtonElement>("#lock-run")!;
  const cancel = document.querySelector<HTMLButtonElement>("#lock-cancel")!;
  const status = document.querySelector<HTMLElement>("#lock-status")!;
  const results = document.querySelector<HTMLElement>("#lock-results")!;
  const label = run.textContent;

  let files: File[] = [];
  let links: string[] = [];
  let worker: Worker | undefined;
  let active: AbortController | undefined;

  function stopWorker() {
    worker?.terminate();
    worker = undefined;
  }

  function startWorker() {
    if (!worker) {
      worker = new Worker(new URL("../../workers/lock-file.ts", import.meta.url), { type: "module" });
      worker.addEventListener("error", stopWorker, { once: true });
    }
    return worker;
  }

  function clearResults() {
    for (const url of links) URL.revokeObjectURL(url);
    links = [];
    results.replaceChildren();
    results.hidden = true;
  }

  function stop() {
    active?.abort();
    active = undefined;
    stopWorker();
  }

  function add(selection: FileList | File[]) {
    stop();
    clearResults();
    files = Array.from(selection);
    list.replaceChildren(...files.map((file) => element("li", `${file.name} · ${formatBytes(file.size)}`)));
    list.hidden = !files.length;
    status.textContent = "";
  }

  async function start() {
    if (active) return;
    const problem = files.length ? check() : "Choose a file first.";
    status.textContent = problem ?? "";
    if (problem) return;
    clearResults();
    // Read the confirmed password once and lock the fields, so every file in the batch uses
    // exactly the password that was checked.
    const secret = password.value;
    const passwordFields = document.querySelectorAll<HTMLInputElement>("#lock-password, #lock-confirm");
    for (const field of passwordFields) field.disabled = true;
    const controller = new AbortController();
    active = controller;
    run.disabled = true;
    run.textContent = task === "lock" ? "Encrypting…" : "Decrypting…";
    cancel.hidden = false;
    results.hidden = false;
    const saved: HTMLAnchorElement[] = [];
    for (const file of files) {
      const row = element("article");
      row.className = "result";
      const message = element("p", `${file.name} · ${formatBytes(file.size)}`);
      const progress = element("progress");
      progress.max = 1;
      progress.value = 0;
      progress.setAttribute("aria-label", `Working on ${file.name}`);
      row.append(message, progress);
      results.append(row);
      try {
        const reply = await runTask<LockReply>(startWorker(), task, { file, password: secret } satisfies LockRequest, {
          signal: controller.signal,
          onProgress(value) { progress.value = value; },
        });
        const seconds = reply.milliseconds / 1000;
        const rate = reply.blob.size >= 1024 * 1024 ? ` (${(reply.blob.size / 1024 / 1024 / seconds).toFixed(0)} MB/s)` : "";
        message.textContent = `${reply.name} · ${formatBytes(reply.blob.size)} · ${done} in ${seconds < 0.1 ? "under 0.1" : seconds.toFixed(1)} s${rate}`;
        const url = URL.createObjectURL(reply.blob);
        links.push(url);
        const anchor = element("a", `Download ${reply.name}`);
        anchor.className = "download";
        anchor.href = url;
        anchor.download = reply.name;
        row.dataset.state = "done";
        row.append(anchor);
        saved.push(anchor);
      } catch (error) {
        if (controller.signal.aborted) {
          message.textContent = `${file.name} — stopped.`;
          break;
        }
        const known = error instanceof Error && error.name === "LockError";
        if (!known) stopWorker();
        row.dataset.state = "error";
        message.textContent = `${file.name} — ${known ? error.message : "Could not read this file. Please try again."}`;
      } finally {
        progress.remove();
      }
    }
    if (saved.length > 1 && !controller.signal.aborted) {
      const all = element("button", "Save all");
      all.type = "button";
      all.addEventListener("click", async () => {
        for (const anchor of saved) {
          anchor.click();
          await new Promise((resolve) => setTimeout(resolve, 400));
        }
      });
      results.append(all);
    }
    if (active === controller) active = undefined;
    for (const field of passwordFields) field.disabled = false;
    run.disabled = false;
    run.textContent = label;
    cancel.hidden = true;
  }

  show.addEventListener("change", () => {
    for (const field of document.querySelectorAll<HTMLInputElement>("#lock-password, #lock-confirm")) {
      field.type = show.checked ? "text" : "password";
    }
  });
  run.addEventListener("click", () => void start());
  for (const field of document.querySelectorAll<HTMLInputElement>("#lock-password, #lock-confirm")) {
    field.addEventListener("keydown", (event) => { if (event.key === "Enter") void start(); });
  }
  cancel.addEventListener("click", stop);
  listenForImages(add, () => true);
  takeFile(route).then((file) => {
    if (file && !files.length) add([file]);
  }).catch(() => {
    if (!files.length) status.textContent = "Could not check for a file from the homepage. You can add it here.";
  });
  window.addEventListener("pagehide", (event) => {
    if (event.persisted) return;
    stop();
    clearResults();
  });
}
