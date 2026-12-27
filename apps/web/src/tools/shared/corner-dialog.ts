import { usableCorners, wholePhoto, type Corners, type Point } from "../../lib/warp";
import type { Size } from "../../lib/print-sheet";

export interface CornerPhoto extends Size {
  url: string;
  turns: number;
  corners: Corners;
}

export function oriented<T extends Size & { turns: number }>(photo: T): Size {
  return photo.turns % 2 ? { width: photo.height, height: photo.width } : photo;
}

export function turnCorners(photo: Size & { turns: number; corners: Corners }) {
  const { height } = oriented(photo);
  const [a, b, c, d] = photo.corners;
  const clockwise = ({ x, y }: Point) => ({ x: height - y, y: x });
  photo.corners = [clockwise(d), clockwise(a), clockwise(b), clockwise(c)];
  photo.turns = (photo.turns + 1) % 4;
}

export function cornerDialog(subject: "card" | "page") {
  const dialog = document.querySelector<HTMLDialogElement>("#corner-adjust")!;
  const title = dialog.querySelector("h2")!;
  const stage = document.querySelector<HTMLElement>("#corner-corner-photo")!;
  const photoImage = stage.querySelector("img")!;
  const guides = stage.querySelector("canvas")!;
  const handles = [...stage.querySelectorAll("button")];
  const cornerError = document.querySelector<HTMLElement>("#corner-corner-error")!;

  let adjustment: { corners: Corners; size: Size; done: (corners: Corners) => void; validateOnDone: boolean } | undefined;
  const invalidShape = `Those corners do not make a usable shape. Move them around the edge of the ${subject} without crossing them.`;

  function open(photo: CornerPhoto, heading: string, alt: string, done: (corners: Corners) => void,
    validateOnDone = false) {
    const size = oriented(photo), ratio = size.width / size.height;
    adjustment = { corners: photo.corners, size, done, validateOnDone };
    title.textContent = heading;
    photoImage.alt = alt;
    photoImage.src = photo.url;
    photoImage.style.width = photo.turns % 2 ? `${100 / ratio}%` : "100%";
    photoImage.style.height = photo.turns % 2 ? `${100 * ratio}%` : "100%";
    photoImage.style.transform = `translate(-50%, -50%) rotate(${90 * photo.turns}deg)`;
    stage.style.aspectRatio = String(ratio);
    stage.style.width = `min(100%, ${52 * ratio}dvh)`;
    cornerError.textContent = "";
    dialog.showModal();
    drawCorners();
  }

  function drawCorners() {
    if (!adjustment) return;
    const { corners, size } = adjustment;
    const { width, height } = stage.getBoundingClientRect();
    guides.width = Math.max(1, Math.round(width * devicePixelRatio));
    guides.height = Math.max(1, Math.round(height * devicePixelRatio));
    const context = guides.getContext("2d");
    context?.beginPath();
    for (const [index, point] of corners.entries()) {
      const x = point.x / size.width, y = point.y / size.height;
      handles[index].style.left = `${100 * x}%`;
      handles[index].style.top = `${100 * y}%`;
      if (index === 0) context?.moveTo(x * guides.width, y * guides.height);
      else context?.lineTo(x * guides.width, y * guides.height);
    }
    if (context) {
      context.closePath();
      context.strokeStyle = "#1a1b4b";
      context.lineWidth = 4 * devicePixelRatio;
      context.stroke();
      context.strokeStyle = "#ffb020";
      context.lineWidth = 2 * devicePixelRatio;
      context.stroke();
    }
  }

  function moveCorner(index: number, x: number, y: number) {
    if (!adjustment) return;
    const { size } = adjustment;
    const corners: [Point, Point, Point, Point] = [...adjustment.corners];
    corners[index] = { x: Math.min(size.width, Math.max(0, x)), y: Math.min(size.height, Math.max(0, y)) };
    if (!adjustment.validateOnDone && !usableCorners(corners, size.width, size.height)) {
      cornerError.textContent = invalidShape;
      return;
    }
    cornerError.textContent = "";
    adjustment.corners = corners;
    drawCorners();
  }

  const arrows = new Map([
    ["ArrowLeft", { x: -1, y: 0 }], ["ArrowRight", { x: 1, y: 0 }],
    ["ArrowUp", { x: 0, y: -1 }], ["ArrowDown", { x: 0, y: 1 }],
  ]);
  for (const [index, handle] of handles.entries()) {
    let drag: { id: number; dx: number; dy: number } | undefined;
    handle.addEventListener("pointerdown", (event) => {
      if (!adjustment || drag || event.button !== 0) return;
      const box = stage.getBoundingClientRect(), point = adjustment.corners[index];
      drag = { id: event.pointerId, dx: event.clientX - box.left - box.width * point.x / adjustment.size.width,
        dy: event.clientY - box.top - box.height * point.y / adjustment.size.height };
      handle.setPointerCapture(event.pointerId);
    });
    handle.addEventListener("pointermove", (event) => {
      if (!adjustment || drag?.id !== event.pointerId) return;
      const box = stage.getBoundingClientRect(), { size } = adjustment;
      moveCorner(index, (event.clientX - box.left - drag.dx) * size.width / box.width,
        (event.clientY - box.top - drag.dy) * size.height / box.height);
    });
    handle.addEventListener("lostpointercapture", () => { drag = undefined; });
    handle.addEventListener("keydown", (event) => {
      const direction = arrows.get(event.key);
      if (!adjustment || !direction) return;
      event.preventDefault();
      const point = adjustment.corners[index];
      const step = event.shiftKey ? 10 : 1;
      moveCorner(index, point.x + direction.x * step, point.y + direction.y * step);
    });
  }
  new ResizeObserver(() => { if (dialog.open) drawCorners(); }).observe(stage);

  document.querySelector("#corner-reset")!.addEventListener("click", () => {
    if (!adjustment) return;
    adjustment.corners = wholePhoto(adjustment.size.width, adjustment.size.height);
    cornerError.textContent = "";
    drawCorners();
  });
  document.querySelector("#corner-done")!.addEventListener("click", () => {
    const current = adjustment;
    if (!current) return;
    if (current.validateOnDone && !usableCorners(current.corners, current.size.width, current.size.height)) {
      cornerError.textContent = invalidShape;
      return;
    }
    dialog.close();
    current.done(current.corners);
  });
  dialog.addEventListener("close", () => {
    if (dialog.open) return;
    adjustment = undefined;
    photoImage.removeAttribute("src");
  });

  return { open, get isOpen() { return dialog.open; } };
}
