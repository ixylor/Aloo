import { runTask } from "../../../../../packages/worker-runtime/src/index";
import type { PhotoDpiInfo } from "../../workers/photo-dpi";
import { editedImageName } from "../shared/image-downloads";
import { pictureResult, singlePicture } from "../shared/picture-client";
import { photoWorker } from "../shared/photo-worker";

const worker = photoWorker(() => new Worker(new URL("../../workers/photo-dpi.ts", import.meta.url), { type: "module" }));
const result = pictureResult(undefined, worker);
const settings = document.querySelector<HTMLFieldSetElement>("#dpi-settings")!;
const input = settings.querySelector("input")!;
const current = document.querySelector<HTMLElement>("#dpi-current")!;
const printSize = document.querySelector<HTMLElement>("#dpi-print-size")!;
let selection: AbortController | undefined;
let photo: { file: File; info: PhotoDpiInfo } | undefined;

function render() {
  result.clear();
  printSize.textContent = "";
  const dpi = input.valueAsNumber;
  if (!input.validity.valid) {
    result.showError(new Error("Enter a whole number from 1 to 2400."));
    return;
  }
  if (!photo) return;
  const { file, info: { width, height, type } } = photo;
  const millimetres = (pixels: number) => Math.round(pixels * 254 / dpi) / 10;
  printSize.textContent = `${width} × ${height} px at ${dpi} DPI prints at ${millimetres(width)} × ${millimetres(height)} mm.`;
  const name = editedImageName(file, `${dpi}dpi`, type === "jpeg" ? "jpg" : "png");
  result.schedule<Blob>("save", { file, dpi, type }, (blob) => {
    result.show(`Ready to save at ${dpi} DPI.`, undefined, result.link(blob, name));
  });
}

singlePicture("/photo-dpi", async (file) => {
  selection?.abort();
  selection = new AbortController();
  const { signal } = selection;
  result.clear();
  photo = undefined;
  printSize.textContent = "";
  current.textContent = "Checking the photo…";
  try {
    const info = await runTask<PhotoDpiInfo>(worker.start(), "inspect", file, { signal });
    if (signal.aborted) return;
    photo = { file, info };
    const { dpi } = info;
    current.textContent = dpi
      ? `Now: ${dpi.x === dpi.y ? dpi.x : `${dpi.x} × ${dpi.y}`} DPI`
      : "This file does not say its DPI.";
    render();
  } catch (error) {
    if (signal.aborted) return;
    current.textContent = "";
    result.showError(error);
  }
});

input.addEventListener("input", render);
for (const button of settings.querySelectorAll("button")) {
  button.addEventListener("click", () => {
    input.value = button.value;
    render();
  });
}
