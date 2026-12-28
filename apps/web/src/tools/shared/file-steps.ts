import { takeFile } from "../../lib/saved-data";
import { formatBytes } from "../../lib/format";
import { outputFiles } from "./output-file";

const work = document.querySelector<HTMLElement>(".file-work");
const action = work?.querySelector<HTMLButtonElement>(".file-action button");
const note = work?.querySelector<HTMLElement>("[data-action-note]");
const working = work?.querySelector<HTMLElement>("[data-working]");
const cancel = work?.querySelector<HTMLButtonElement>("[data-cancel-work]");
/** This page's address without the slash some hosts add at the end. */
export const route = location.pathname.replace(/\/$/, "");
/** Pages without an action button, such as Signature maker, make their file straight away. */
export const hasAction = Boolean(action);
let selected: File[] = [];
let run: ((signal: AbortSignal) => void | Promise<void>) | undefined;
let running: AbortController | undefined;
let syncResult: (() => void) | undefined;

/** Draws a picture at screen size, so a large photo does not stay in memory. Gives its full size. */
export async function drawPicture(canvas: HTMLCanvasElement, picture: Blob) {
  const bitmap = await createImageBitmap(picture);
  const { width, height } = bitmap;
  const scale = Math.min(1, 1000 / Math.max(width, height));
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext("2d");
  if (context) context.imageSmoothingQuality = "high";
  context?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return { width, height };
}

export function setAction(prepare?: typeof run, label?: string) {
  running?.abort();
  running = undefined;
  run = prepare;
  if (label && action) action.textContent = label;
  updateAction();
}

function updateAction() {
  if (!action || !note || !working) return;
  const busy = Boolean(running);
  action.disabled = busy || !run;
  working.hidden = !busy;
  note.hidden = busy;
  note.textContent = run ? "Nothing has run yet. Press the button to start."
    : selected.length ? `Nothing has run yet. ${work!.dataset.waits ?? "Check the settings first."}` : "Choose a file first.";
}

export function setupWorkArea() {
  if (!work) return;
  const stage = work.querySelector<HTMLElement>(".stage")!;
  const panel = work.querySelector<HTMLElement>(".file-panel")!;
  const picker = panel.querySelector("#drop-image");
  const editors = work.dataset.editor ? [...panel.querySelectorAll<HTMLElement>(work.dataset.editor)] : [];
  const files = stage.querySelector<HTMLElement>("[data-selected]")!;
  const carried = stage.querySelector<HTMLElement>("[data-carried]")!;
  const preview = stage.querySelector<HTMLElement>("[data-finished-preview]")!;
  const next = panel.querySelector<HTMLElement>(".file-next")!;
  // What was made comes first; until there is something, these are hidden and the settings are on top.
  panel.prepend(...[...panel.children].filter((node) => node.matches('section.result, [aria-label="Results"], [aria-label="Result"], #image-status, #image-zip, .pdf-page-preview')), next);
  if (picker && !picker.closest("form")) stage.append(picker);
  if (editors.length) stage.prepend(...editors);
  if (route === "/redact-pdf") void takeFile(route).catch(() => {});
  const actions = panel.querySelectorAll<HTMLButtonElement>("[data-testid=action]");
  for (const button of actions) {
    button.classList.add("btn", "main");
  }

  function showFiles(incoming: File[], from?: string) {
    selected = incoming;
    files.replaceChildren(...incoming.slice(0, 20).map((file) => {
      const item = document.createElement("div");
      if ((!editors.length || route === "/meme-maker") && file.type.startsWith("image/") && incoming.length <= 4) {
        const pic = document.createElement("canvas");
        pic.hidden = true;
        pic.setAttribute("aria-hidden", "true");
        void drawPicture(pic, file).then(() => { pic.hidden = false; }).catch(() => {});
        item.append(pic);
      }
      const label = document.createElement("span");
      label.className = "file-label";
      const name = document.createElement("b");
      name.textContent = file.name;
      label.append(name, `, ${formatBytes(file.size)}`);
      item.append(label);
      return item;
    }));
    files.hidden = !incoming.length;
    // Only a heavy file can be a very large photo, so most pages never load this.
    const heavy = incoming.filter((file) => file.size > 2_000_000 && file.type.startsWith("image/"));
    if (heavy.length) void import("./large-photo").then(({ noteLargePhoto }) => noteLargePhoto(files, heavy, () => selected === incoming)).catch(() => {});
    carried.hidden = !from;
    carried.textContent = from ? `Brought along from ${from}. No need to add it again.` : "";
    updateAction();
  }
  document.addEventListener("alloo:file-selection", (event) => {
    const { files, from } = (event as CustomEvent<{ files: File[]; from?: string }>).detail;
    if (!from || !selected.length) showFiles(files, from);
  });

  action?.addEventListener("click", async () => {
    if (!run || running) return;
    const controller = new AbortController();
    running = controller;
    updateAction();
    cancel?.focus({ preventScroll: true });
    try {
      await run(controller.signal);
    } finally {
      if (running === controller) {
        running = undefined;
        const focused = cancel === document.activeElement;
        updateAction();
        syncResult?.();
        if (focused) {
          const end = panel.querySelector<HTMLElement>("a.download[href]:not([hidden])") ?? action;
          end.focus({ preventScroll: true });
          // Show what came of it, a finished file or the reason it did not work, not only the button.
          const said = [...panel.querySelectorAll<HTMLElement>('.result, [data-state="error"]')].find((node) => node.offsetWidth);
          (said ?? end).scrollIntoView({ block: "nearest" });
        }
      }
    }
  });
  cancel?.addEventListener("click", () => {
    running?.abort();
    running = undefined;
    updateAction();
    action?.focus();
  });

  let previous: HTMLAnchorElement | undefined;
  let before: File | undefined;
  let previousBlob: Blob | undefined;
  let version = 0;
  let told = false;
  let dispose: (() => void) | undefined;
  syncResult = () => {
    const all = [...panel.querySelectorAll<HTMLAnchorElement>("a[download][href]")].filter((link) =>
      outputFiles.has(link) && !link.closest("[hidden]"));
    const single = !running && all.length === 1 ? all[0] : undefined;
    const hasError = [...panel.querySelectorAll('[data-state="error"]')].some((error) => !error.closest("[hidden]"));
    if (hasError) void import("./sorry").then(({ sorry }) => sorry(panel)).catch(() => {});
    // What came of it may start off the screen, above the settings. Bring it in, but never while someone types.
    const tell = !running && (hasError || all.length > 0);
    if (tell && !told && !document.activeElement?.matches("input:not([type=file]), textarea, select")) {
      [...panel.querySelectorAll<HTMLElement>('.result, [data-state="error"]')].find((node) => node.offsetWidth)?.scrollIntoView({ block: "nearest" });
    }
    told = tell;
    const hideNote = Boolean(running || all.length || hasError);
    if (note && note.hidden !== hideNote) note.hidden = hideNote;
    for (const link of all) link.classList.toggle("main", link === single);
    for (const button of actions) button.classList.toggle("main", !all.length && !hasError);
    work.classList.toggle("has-output", all.length > 0);
    const original = selected.length === 1 ? selected[0] : undefined;
    const blob = single && outputFiles.get(single);
    if (previous === single && previousBlob === blob && before === original) return;
    previousBlob = blob;
    previous = single;
    before = original;
    const current = ++version;
    dispose?.();
    dispose = undefined;
    next.hidden = preview.hidden = true;
    preview.replaceChildren();
    next.replaceChildren();
    files.hidden = !selected.length;
    if (!single || !blob) return;
    void import("./finished-file").then(({ showFinishedFile }) => {
      if (current !== version || !single.isConnected) return;
      dispose = showFinishedFile(work, single, blob, original, files, preview, next);
    });
  };
  new MutationObserver(syncResult).observe(panel, {
    subtree: true, childList: true, attributes: true, attributeFilter: ["hidden", "href", "data-state"],
  });
  syncResult();
}
