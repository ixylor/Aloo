import { runTask } from "../../../../../packages/worker-runtime/src/index";
import type { Size } from "../../lib/print-sheet";
import { moveItem } from "../../lib/pdf-layout";
import { takeFile } from "../../lib/saved-data";
import { listenForImages } from "./image-client";

export interface PhotoListItem {
  file: File;
  size: Size;
  url: string;
}

export interface SheetPhoto extends PhotoListItem {
  copies: HTMLInputElement;
}

type PhotoListOptions<T extends PhotoListItem> = {
  prefix: string;
  route: string;
  limit: number;
  limitMessage: string;
  startWorker: () => Worker;
  changed: () => void;
  listChanged?: () => void;
} & (
  { copies?: true; makePhoto: (photo: SheetPhoto, row: HTMLLIElement) => T } |
  { copies: false; makePhoto: (photo: PhotoListItem, row: HTMLLIElement) => T }
);

export function sheetPhotos<T extends PhotoListItem>(options: PhotoListOptions<T>) {
  const { prefix, route, limit, limitMessage, startWorker, changed, listChanged } = options;
  const opening = document.querySelector<HTMLElement>(`#${prefix}-opening`)!;
  const errors = document.querySelector<HTMLElement>(`#${prefix}-file-errors`)!;
  const list = document.querySelector<HTMLUListElement>(`#${prefix}-people`)!;
  const template = document.querySelector<HTMLTemplateElement>(`#${prefix}-person`)!;
  const photos: T[] = [];
  const queue: File[] = [];
  const lifetime = new AbortController();
  const { signal } = lifetime;
  let loading = false;
  let openingPhoto = false;
  let pickedFiles = false;

  function appendPhoto(file: File, image: Size & { blob: Blob }) {
    const row = template.content.firstElementChild!.cloneNode(true) as HTMLLIElement;
    const url = URL.createObjectURL(image.blob);
    const item = { file, size: { width: image.width, height: image.height }, url };
    const photo = options.copies === false ? options.makePhoto(item, row)
      : options.makePhoto({ ...item, copies: row.querySelector("[data-count]")! }, row);
    row.querySelector("img")!.src = url;
    if (options.copies === false) row.querySelector("[data-filename]")!.textContent = file.name;
    else row.querySelector("[data-copies]")!.textContent = `Copies of ${file.name}`;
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
      openingPhoto = true;
      opening.textContent = `Opening ${file.name}…`;
      try {
        const image = await runTask<Size & { blob: Blob }>(startWorker(), "preview", file, { signal });
        if (!signal.aborted) appendPhoto(file, image);
      } catch (error) {
        if (!signal.aborted) fileError(`${file.name}: ${(error as Error).message}`);
      } finally {
        openingPhoto = false;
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
    get expectedCount() { return photos.length + queue.length + Number(openingPhoto); },
    move(photo: T, direction: -1 | 1) {
      const from = photos.indexOf(photo);
      const to = from + direction;
      if (from < 0 || to < 0 || to >= photos.length) return;
      const row = list.children[from];
      list.insertBefore(row, list.children[direction < 0 ? to : to + 1] ?? null);
      photos.splice(0, photos.length, ...moveItem(photos, from, to));
      listChanged?.();
      changed();
    },
    stop() {
      lifetime.abort();
      queue.length = 0;
      for (const { url } of photos) URL.revokeObjectURL(url);
    },
  };
}
