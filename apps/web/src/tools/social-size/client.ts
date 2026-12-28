import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { socialSizes } from "../../lib/photo-fun";
import type { PictureOutput, SocialRequest } from "../../workers/photo-fun";
import { cropRect, drawCropFrame, listenForCropFrame, type Position } from "../shared/crop-frame";
import { imageStem } from "../shared/image-downloads";
import { photoFunWorker, pictureResult, singlePicture } from "../shared/picture-client";

const settings = document.querySelector("#social-settings")!;
const size = document.querySelector<HTMLSelectElement>("#social-size")!;
const space = document.querySelector<HTMLSelectElement>("#social-space")!;
const colour = document.querySelector<HTMLInputElement>("#social-colour")!;
const colourLabel = document.querySelector<HTMLElement>("#social-colour-label")!;
const crop = document.querySelector<HTMLElement>("#social-crop")!;
const frame = crop.querySelector<HTMLButtonElement>("#crop-frame")!;
const image = crop.querySelector("img")!;
const result = pictureResult(undefined, photoFunWorker);
const centre = { x: .5, y: .5 };
let position = centre;
type Preview = { blob: Blob; width: number; height: number };
let source: (Omit<Preview, "blob"> & { file: File }) | undefined;
let opening: AbortController | undefined;
let previewUrl: string | undefined;

const selectedSize = () => socialSizes.find(({ id }) => id === size.value) ?? socialSizes[0];

function refresh() {
  colourLabel.hidden = space.value !== "own";
  // The picture stands outside this part of the settings, so its frame is hidden by itself.
  frame.hidden = crop.hidden = !source || space.value !== "crop";
  if (!source) return;
  const target = selectedSize();
  if (!crop.hidden) drawCropFrame(frame, cropRect(source.width, source.height, target, position), source);
  const request: SocialRequest = {
    file: source.file, size: target.id, space: space.value, colour: colour.value,
    position: crop.hidden ? centre : position,
  };
  result.schedule<PictureOutput>("social", request, ({ blob, preview, width, height }) => {
    const name = `${imageStem(request.file)}-${width}x${height}.jpg`;
    result.show(`${width} × ${height} px`, preview, result.link(blob, name));
  });
}

function move(next: Position) {
  const clamp = (n: number) => Math.max(0, Math.min(1, n));
  const x = clamp(next.x), y = clamp(next.y);
  if (x === position.x && y === position.y) return;
  position = { x, y };
  refresh();
}

listenForCropFrame(frame, () => {
  if (!source || crop.hidden) return;
  const photo = source;
  const target = selectedSize();
  const box = cropRect(photo.width, photo.height, target, position);
  const travelX = image.clientWidth * (1 - box.width / photo.width);
  const travelY = image.clientHeight * (1 - box.height / photo.height);
  const start = position;
  return (dx, dy) => {
    if (source !== photo || crop.hidden || selectedSize() !== target) return;
    move({ x: start.x + (travelX > .01 ? dx / travelX : 0), y: start.y + (travelY > .01 ? dy / travelY : 0) });
  };
}, () => {}, (dx, dy, shift) => {
  if (!source || crop.hidden) return;
  const box = cropRect(source.width, source.height, selectedSize(), position);
  const step = shift ? .1 : .02;
  move({
    x: position.x + (source.width - box.width > .01 ? dx * step : 0),
    y: position.y + (source.height - box.height > .01 ? dy * step : 0),
  });
});

function clearSource() {
  opening?.abort();
  source = undefined;
  crop.hidden = true;
  image.removeAttribute("src");
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = undefined;
}

async function open(file: File) {
  result.clear();
  clearSource();
  opening = new AbortController();
  const { signal } = opening;
  try {
    const { blob, width, height } = await runTask<Preview>(photoFunWorker.start(), "preview", file, { signal });
    if (signal.aborted) return;
    source = { file, width, height };
    position = centre;
    previewUrl = URL.createObjectURL(blob);
    image.src = previewUrl;
    refresh();
  } catch (error) {
    if (!signal.aborted) result.showError(error);
  }
}

settings.addEventListener("input", (event) => {
  if (event.target === size) position = centre;
  refresh();
});
singlePicture("/social-size", (file) => void open(file));
window.addEventListener("pagehide", (event) => {
  if (event.persisted) return;
  result.clear();
  clearSource();
  photoFunWorker.stop();
});
