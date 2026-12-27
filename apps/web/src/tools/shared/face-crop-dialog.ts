import { cropRect, drawCropFrame, listenForCropFrame, type Position } from "./crop-frame";

interface Size { width: number; height: number }

interface CropPhoto {
  url: string;
  size: Size;
  position: Position;
  zoom: number;
}

export function faceCropDialog(dialog: HTMLDialogElement, selectedSize: () => Size, changed: () => void) {
  const title = dialog.querySelector("h2")!;
  const image = dialog.querySelector("img")!;
  const frame = dialog.querySelector<HTMLElement>("#crop-frame")!;
  const zoom = dialog.querySelector<HTMLInputElement>('input[type="range"]')!;
  let adjusting: CropPhoto | undefined;

  function photoCrop(photo: CropPhoto) {
    return cropRect(photo.size.width, photo.size.height, selectedSize(), photo.position, photo.zoom);
  }

  function updateFrame() {
    if (adjusting) drawCropFrame(frame, photoCrop(adjusting), adjusting.size);
  }

  function move(photo: CropPhoto, x: number, y: number) {
    const clamp = (value: number) => Math.max(0, Math.min(1, value));
    const position = { x: clamp(x), y: clamp(y) };
    if (position.x === photo.position.x && position.y === photo.position.y) return;
    photo.position = position;
    updateFrame();
    changed();
  }

  listenForCropFrame(frame, () => {
    const photo = adjusting;
    if (!photo) return;
    const box = photoCrop(photo);
    const travelX = image.clientWidth * (1 - box.width / photo.size.width);
    const travelY = image.clientHeight * (1 - box.height / photo.size.height);
    const start = photo.position;
    return (dx, dy) => {
      if (adjusting === photo) move(photo, start.x + (travelX > 0.01 ? dx / travelX : 0),
        start.y + (travelY > 0.01 ? dy / travelY : 0));
    };
  }, () => {}, (dx, dy, shift) => {
    if (!adjusting) return;
    const box = photoCrop(adjusting);
    const step = shift ? 0.1 : 0.02;
    move(adjusting, adjusting.position.x + (box.width < adjusting.size.width ? dx * step : 0),
      adjusting.position.y + (box.height < adjusting.size.height ? dy * step : 0));
  });
  zoom.addEventListener("input", () => {
    if (!adjusting) return;
    adjusting.zoom = zoom.valueAsNumber;
    updateFrame();
    changed();
  });
  dialog.querySelector("[data-crop-done]")!.addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => {
    adjusting = undefined;
    image.removeAttribute("src");
  });

  return (photo: CropPhoto, label: string) => {
    adjusting = photo;
    title.textContent = label;
    image.src = photo.url;
    zoom.value = String(photo.zoom);
    updateFrame();
    dialog.showModal();
  };
}
