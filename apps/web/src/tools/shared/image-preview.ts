import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { imageWorker } from "./image-client";

type Preview<Settings> = {
  controller: AbortController;
  opening?: Promise<void>;
  updating?: Promise<void>;
  originalUrl?: string;
  editedUrl?: string;
  rendered?: Settings;
  note: string;
};

export function liveImagePreview<Settings>(options: {
  preview: HTMLElement;
  openTask: string;
  editTask: string;
  settings: () => Settings | undefined;
  showOriginal?: () => boolean;
  status: () => void;
}) {
  const { preview } = options;
  const image = preview.querySelector("img")!;
  const worker = imageWorker();
  let source: Preview<Settings> | undefined;

  function show() {
    const url = options.showOriginal?.() || options.settings() === undefined
      ? source?.originalUrl : source?.editedUrl ?? source?.originalUrl;
    if (url && image.getAttribute("src") !== url) image.src = url;
    preview.hidden = !url;
  }

  async function openPreview(session: Preview<Settings>, file: File) {
    const { signal } = session.controller;
    try {
      const blob = await runTask<Blob>(worker.start(), options.openTask, file, { signal });
      if (signal.aborted) return;
      session.originalUrl = URL.createObjectURL(blob);
      session.note = "";
      show();
    } catch (error) {
      if (signal.aborted) return;
      const message = error instanceof Error ? error.message : "This image could not be opened.";
      session.note = `${file.name} — ${message}`;
    }
    options.status();
  }

  function update() {
    const session = source;
    if (!session) return;
    const { signal } = session.controller;
    return session.updating ??= (async () => {
      await session.opening;
      if (!session.originalUrl) return;
      let choice = options.settings();
      while (!signal.aborted && choice !== undefined && session.rendered !== choice) {
        try {
          const blob = await runTask<Blob>(worker.start(), options.editTask, choice, { signal });
          if (!signal.aborted && choice === options.settings()) {
            const oldUrl = session.editedUrl;
            session.editedUrl = URL.createObjectURL(blob);
            session.note = "";
            show();
            if (oldUrl) URL.revokeObjectURL(oldUrl);
          }
        } catch {
          if (!signal.aborted && choice === options.settings()) {
            session.note = "Could not update the preview. You can still save the photos.";
          }
        }
        if (!signal.aborted && choice === options.settings()) {
          session.rendered = choice;
          options.status();
        }
        choice = options.settings();
      }
    })().finally(() => { session.updating = undefined; });
  }

  function clear() {
    source?.controller.abort();
    worker.stop();
    if (source?.originalUrl) URL.revokeObjectURL(source.originalUrl);
    if (source?.editedUrl) URL.revokeObjectURL(source.editedUrl);
    source = undefined;
    preview.hidden = true;
    image.removeAttribute("src");
  }

  return {
    get note() { return source?.note ?? ""; },
    clearNote() { if (source?.originalUrl) source.note = ""; },
    open(file: File) {
      source = { controller: new AbortController(), note: "Opening preview…" };
      source.opening = openPreview(source, file);
      options.status();
    },
    update,
    show,
    clear,
  };
}
