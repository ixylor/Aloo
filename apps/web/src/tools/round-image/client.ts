import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { shapeBox, type PhotoShape } from "../../lib/picture-cuts";
import type { CutResult, ShapeRequest } from "../../workers/picture-cuts";
import { drawCropFrame, listenForCropFrame, type CropRect } from "../shared/crop-frame";
import { editedImageName } from "../shared/image-downloads";
import { pictureResult, pictureWorker, singlePicture } from "../shared/picture-client";

const settings = document.querySelector<HTMLFieldSetElement>("#shape-settings")!;
const choice = document.querySelector<HTMLSelectElement>("#shape-choice")!;
const corners = document.querySelector<HTMLSelectElement>("#shape-corners")!;
const radius = document.querySelector<HTMLInputElement>("#shape-radius")!;
const radiusLabel = document.querySelector<HTMLLabelElement>("#shape-radius-label")!;
const zoom = document.querySelector<HTMLInputElement>("#shape-zoom")!;
const crop = document.querySelector<HTMLElement>("#shape-crop")!;
const frame = crop.querySelector<HTMLButtonElement>("#crop-frame")!;
const image = crop.querySelector("img")!;
const result = pictureResult();
type Preview = { width: number; height: number; blob: Blob };
let source: (Omit<Preview, "blob"> & { file: File }) | undefined;
let square: CropRect;
let opening: AbortController | undefined;
let previewUrl: string | undefined;

function refresh() {
  const shape = choice.value as PhotoShape;
  radiusLabel.hidden = shape !== "rounded";
  frame.hidden = crop.hidden = !source || shape === "oval" || shape === "rounded";
  if (!source) return;
  const { file, width, height } = source;
  const box = crop.hidden ? shapeBox(width, height, shape) : square;
  if (!crop.hidden) drawCropFrame(frame, box, source);
  const request: ShapeRequest = { file, shape, box, roundness: radius.valueAsNumber, corners: corners.value as ShapeRequest["corners"] };
  result.schedule<CutResult>("shape", request, ({ blob, preview, width, height }) => {
    result.show(`${width} × ${height} px`, preview, result.link(blob, editedImageName(file, "round", "png")));
  });
}

function move(box: CropRect, dx: number, dy: number) {
  if (!source || crop.hidden) return;
  const x = Math.max(0, Math.min(source.width - box.width, Math.round(box.x + dx)));
  const y = Math.max(0, Math.min(source.height - box.height, Math.round(box.y + dy)));
  if (x === square.x && y === square.y) return;
  square = { ...box, x, y };
  refresh();
}

/** Zooming keeps the middle of the square where it is, as far as the photo's edges allow. */
function resize() {
  if (!source) return;
  const side = Math.max(1, Math.round(Math.min(source.width, source.height) * 100 / zoom.valueAsNumber));
  const x = Math.round(square.x + (square.width - side) / 2);
  const y = Math.round(square.y + (square.height - side) / 2);
  square = {
    x: Math.max(0, Math.min(source.width - side, x)), y: Math.max(0, Math.min(source.height - side, y)), width: side, height: side,
  };
}

listenForCropFrame(frame, () => {
  if (!source || !image.clientWidth || !image.clientHeight) return;
  const original = source;
  const box = square;
  const sx = source.width / image.clientWidth;
  const sy = source.height / image.clientHeight;
  return (x, y) => {
    if (source === original) move(box, x * sx, y * sy);
  };
}, () => {}, (x, y, shift) => {
  const step = shift ? 10 : 1;
  move(square, x * step, y * step);
});

function clearPreview() {
  opening?.abort();
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = undefined;
  image.removeAttribute("src");
  source = undefined;
  crop.hidden = true;
}

async function open(file: File) {
  clearPreview();
  result.clear();
  opening = new AbortController();
  const { signal } = opening;
  try {
    const { blob, width, height } = await runTask<Preview>(pictureWorker.start(), "preview", file, { signal });
    if (signal.aborted) return;
    source = { file, width, height };
    square = shapeBox(width, height, "circle");
    zoom.value = "100";
    previewUrl = URL.createObjectURL(blob);
    image.src = previewUrl;
    refresh();
  } catch (error) {
    if (!signal.aborted) result.showError(error);
  }
}

settings.addEventListener("input", (event) => {
  if (event.target === zoom) resize();
  refresh();
});
singlePicture("/round-image", (file) => void open(file));
window.addEventListener("pagehide", (event) => {
  if (event.persisted) return;
  result.clear();
  clearPreview();
  pictureWorker.stop();
});
