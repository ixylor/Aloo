import { runTask } from "../../../../../packages/worker-runtime/src/index";
import type { Size } from "../../lib/print-sheet";
import { takeFile } from "../../lib/saved-data";
import { listenForImages } from "./image-client";

export interface SheetPhoto {
  file: File;
  size: Size;
  url: string;
  copies: HTMLInputElement;
}

export function sheetPhotos<T extends SheetPhoto>({ prefix, route, limit, limitMessage, startWorker,
  makePhoto, changed, listChanged }: {
  prefix: string;
  route: string;
  limit: number;
  limitMessage: string;
  startWorker: () => Worker;
  makePhoto: (photo: SheetPhoto, row: HTMLLIElement) => T;
  changed: () => void;
  listChanged?: () => void;
}) {
  const opening = document.querySelector<HTMLElement>(`#${prefix}-opening`)!;
  const errors = document.querySelector<HTMLElement>(`#${prefix}-file-errors`)!;
  const list = document.querySelector<HTMLUListElement>(`#${prefix}-people`)!;
  const template = document.querySelector<HTMLTemplateElement>(`#${prefix}-person`)!;
  const photos: T[] = [];
  const queue: File[] = [];
  const lifetime = new AbortController();
  const { signal } = lifetime;
  let loading = false;
  let pickedFiles = false;

  function appendPhoto(file: File, image: Size & { blob: Blob }) {
    const row = template.content.firstElementChild!.cloneNode(true) as HTMLLIElement;
    const url = URL.createObjectURL(image.blob);
    const photo = makePhoto({
      file, size: { width: image.width, height: image.height }, url, copies: row.querySelector("[data-count]")!,
    }, row);
    row.querySelector("img")!.src = url;
    row.querySelector("[data-copies]")!.textContent = `Copies of ${file.name}`;
    const remove = row.querySelector<HTMLButtonElement>("[data-remove]")!;
    remove.setAttribute("aria-label", `Remove ${file.name}`);
    remove.addEventListener("click", () => {
      photos.splice(photos.indexOf(photo), 1);
      row.remove();
      URL.revokeObjectURL(url);
      listChanged?.();
      changed();
    });
    photos.push(photo);
    list.append(row);
    listChanged?.();
  }

  function fileError(message: string) {
    errors.textContent = [errors.textContent, message].filter(Boolean).join("\n");
    errors.hidden = false;
  }

  async function add(files: FileList | File[]) {
    if (signal.aborted) return;
    pickedFiles = true;
    if (!loading) {
      errors.textContent = "";
      errors.hidden = true;
    }
    const room = limit - photos.length - queue.length - Number(loading);
    if (files.length > room) fileError(limitMessage);
    queue.push(...Array.from(files).slice(0, Math.max(0, room)));
    if (loading || !queue.length) return;
    loading = true;
    changed();
    while (queue.length && !signal.aborted) {
      const file = queue.shift()!;
      opening.textContent = `Opening ${file.name}…`;
      try {
        const image = await runTask<Size & { blob: Blob }>(startWorker(), "preview", file, { signal });
        if (!signal.aborted) appendPhoto(file, image);
      } catch (error) {
        if (!signal.aborted) fileError(`${file.name}: ${(error as Error).message}`);
      }
    }
    loading = false;
    opening.textContent = "";
    if (!signal.aborted) changed();
  }

  list.addEventListener("input", changed);
  listenForImages(add);
  takeFile(route).then((incoming) => {
    if (incoming && !pickedFiles && !signal.aborted) void add([incoming]);
  }).catch(() => {
    if (!pickedFiles && !signal.aborted) fileError("Could not check for a photo from the homepage. You can add it here.");
  });

  return {
    photos,
    get loading() { return loading; },
    stop() {
      lifetime.abort();
      queue.length = 0;
      for (const { url } of photos) URL.revokeObjectURL(url);
    },
  };
}
