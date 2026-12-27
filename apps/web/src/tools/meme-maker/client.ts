import { runTask } from "../../../../../packages/worker-runtime/src/index";
import type { MemeRequest, PictureOutput } from "../../workers/photo-fun";
import { editedImageName } from "../shared/image-downloads";
import { photoFunWorker, pictureResult, singlePicture } from "../shared/picture-client";

const settings = document.querySelector("#meme-settings")!;
const top = document.querySelector<HTMLTextAreaElement>("#meme-top")!;
const bottom = document.querySelector<HTMLTextAreaElement>("#meme-bottom")!;
const where = document.querySelector<HTMLSelectElement>("#meme-where")!;
const size = document.querySelector<HTMLInputElement>("#meme-size")!;
const colour = document.querySelector<HTMLSelectElement>("#meme-colour")!;
const capitals = document.querySelector<HTMLInputElement>("#meme-capitals")!;
const result = pictureResult(undefined, photoFunWorker);
const preview = document.querySelector<HTMLImageElement>("#meme-preview")!;
let file: File | undefined;
let previewTask: AbortController | undefined;
let previewUrl: string | undefined;
let previewTimer: ReturnType<typeof setTimeout>;

function clearPreview() {
  clearTimeout(previewTimer);
  previewTask?.abort();
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = undefined;
  preview.hidden = true;
  preview.removeAttribute("src");
}

function refresh() {
  clearPreview();
  const above = where.value === "above";
  colour.disabled = above;
  if (!file || !(top.value.trim() || bottom.value.trim())) {
    result.clear();
    return;
  }
  const request: MemeRequest = {
    file, above, size: size.valueAsNumber, colour: colour.value,
    top: capitals.checked ? top.value.toUpperCase() : top.value,
    bottom: capitals.checked ? bottom.value.toUpperCase() : bottom.value,
  };
  const controller = new AbortController();
  previewTask = controller;
  previewTimer = setTimeout(async () => {
    const { signal } = controller;
    try {
      const blob = await runTask<Blob>(photoFunWorker.start(), "memePreview", request, { signal });
      if (signal.aborted) return;
      previewUrl = URL.createObjectURL(blob);
      preview.src = previewUrl;
      preview.hidden = false;
    } catch {
      // The action shows any error that also affects the finished file.
    }
  }, 120);
  result.schedule<PictureOutput>("meme", request, ({ blob, preview, width, height }) => {
    const name = editedImageName(request.file, "meme", blob.type === "image/jpeg" ? "jpg" : "png");
    result.show(`${width} × ${height} px`, preview, result.link(blob, name));
  });
}

settings.addEventListener("input", refresh);
singlePicture("/meme-maker", (picture) => {
  file = picture;
  refresh();
});
window.addEventListener("pagehide", (event) => {
  if (event.persisted) return;
  result.clear();
  clearPreview();
  photoFunWorker.stop();
});
