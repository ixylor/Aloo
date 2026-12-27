interface Dimensions { width: number; height: number }
export interface CropRect extends Dimensions { x: number; y: number }
export interface Position { x: number; y: number }

export const facePosition = { x: 0.5, y: 1 / 3 };

export function cropRect(width: number, height: number, size: Dimensions, position: Position, zoom = 1): CropRect {
  const ratio = size.width / size.height;
  const cropWidth = Math.min(width, height * ratio) / zoom;
  const cropHeight = Math.min(height, width / ratio) / zoom;
  return {
    x: (width - cropWidth) * position.x,
    y: (height - cropHeight) * position.y,
    width: cropWidth,
    height: cropHeight,
  };
}

export function drawCropFrame(frame: HTMLElement, box: CropRect, source: Dimensions) {
  frame.style.left = `${box.x / source.width * 100}%`;
  frame.style.top = `${box.y / source.height * 100}%`;
  frame.style.width = `${box.width / source.width * 100}%`;
  frame.style.height = `${box.height / source.height * 100}%`;
}

const directions: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
};

type Move = (dx: number, dy: number) => void;

export function listenForCropFrame(
  frame: HTMLElement,
  startDrag: (event: PointerEvent) => Move | undefined,
  endDrag: () => void,
  nudge: (dx: number, dy: number, shift: boolean) => void,
) {
  let drag: { id: number; x: number; y: number; move: Move } | undefined;
  frame.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || drag) return;
    const move = startDrag(event);
    if (!move) return;
    frame.setPointerCapture(event.pointerId);
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, move };
  });
  frame.addEventListener("pointermove", (event) => {
    if (drag?.id === event.pointerId) drag.move(event.clientX - drag.x, event.clientY - drag.y);
  });
  frame.addEventListener("lostpointercapture", (event) => {
    if (drag?.id !== event.pointerId) return;
    drag = undefined;
    endDrag();
  });
  frame.addEventListener("keydown", (event) => {
    if (drag || !Object.hasOwn(directions, event.key)) return;
    event.preventDefault();
    nudge(...directions[event.key], event.shiftKey);
  });
}
