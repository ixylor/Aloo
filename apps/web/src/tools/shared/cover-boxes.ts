import { boxFrom, keepInside, maxBoxes, pixelBox } from "../../lib/hide-details";
import { drawCropFrame, type CropRect } from "./crop-frame";

type Dimensions = Pick<CropRect, "width" | "height">;
type Entry = { box: CropRect; fill: HTMLElement; button: HTMLButtonElement; item: HTMLLIElement };
type Drag = {
  id: number; x: number; y: number; scaleX: number; scaleY: number;
  start: CropRect; entry?: Entry; resize: boolean; changed: boolean;
};

/** Shared pointer and keyboard editor for solid or patterned covers. */
export function editCoverBoxes({ stage, surface, add, limit, list, change, begin }: {
  stage: HTMLElement;
  surface: HTMLElement;
  add: HTMLButtonElement;
  limit: HTMLElement;
  list: HTMLUListElement;
  change: () => void;
  begin: () => void;
}) {
  const entries: Entry[] = [];
  const draft = document.createElement("span");
  draft.className = "box-fill";
  draft.hidden = true;
  stage.append(draft);
  let picture: Dimensions | undefined;
  let drag: Drag | undefined;
  let selected: Entry | undefined;

  function draw(entry: Entry, box: CropRect) {
    if (!picture) return;
    entry.box = box;
    const area = pixelBox(box, picture.width, picture.height);
    drawCropFrame(entry.fill, area, picture);
    const { style } = entry.button;
    style.setProperty("--x", `${area.x / picture.width * 100}%`);
    style.setProperty("--y", `${area.y / picture.height * 100}%`);
    style.setProperty("--w", `${area.width / picture.width * 100}%`);
    style.setProperty("--h", `${area.height / picture.height * 100}%`);
  }

  function labelBoxes() {
    for (const [index, entry] of entries.entries()) {
      entry.button.setAttribute("aria-label", `Box ${index + 1}`);
      entry.item.firstElementChild!.textContent = `Remove box ${index + 1}`;
    }
    list.hidden = entries.length === 0;
    add.disabled = entries.length >= maxBoxes;
    limit.hidden = !add.disabled;
  }

  function remove(entry: Entry, fromList: boolean) {
    if (drag) return;
    const index = entries.indexOf(entry);
    entries.splice(index, 1);
    entry.fill.remove();
    entry.button.remove();
    entry.item.remove();
    labelBoxes();
    const next = entries[index] ?? entries[index - 1];
    const focus = fromList ? next?.item.querySelector("button") : next?.button;
    if (selected === entry) selected = next;
    (focus ?? add).focus({ preventScroll: true });
    change();
  }

  const arrows: Record<string, [number, number]> = {
    ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
  };

  function resized(box: CropRect, dx: number, dy: number): CropRect {
    return {
      ...box,
      width: Math.min(picture!.width - box.x, Math.max(1, box.width + dx)),
      height: Math.min(picture!.height - box.y, Math.max(1, box.height + dy)),
    };
  }

  function moved(box: CropRect, dx: number, dy: number): CropRect {
    return keepInside({ ...box, x: box.x + dx, y: box.y + dy }, picture!.width, picture!.height);
  }

  function addBox(box: CropRect, focus = true) {
    if (entries.length >= maxBoxes) return;
    const fill = document.createElement("span");
    fill.className = "box-fill";
    const button = document.createElement("button");
    button.type = "button";
    button.className = "box-control";
    button.setAttribute("aria-describedby", "box-help");
    const handle = document.createElement("span");
    handle.className = "box-handle";
    handle.setAttribute("aria-hidden", "true");
    button.append(handle);
    const item = document.createElement("li");
    const removeButton = document.createElement("button");
    removeButton.type = "button";
    item.append(removeButton);
    const entry = { box, fill, button, item };
    stage.append(fill, button);
    list.append(item);
    entries.push(entry);
    draw(entry, box);
    labelBoxes();
    if (focus) select(entry);
    button.addEventListener("focus", () => { selected = entry; });
    removeButton.addEventListener("click", () => remove(entry, true));
    button.addEventListener("keydown", (event) => {
      if (drag || !picture) return;
      if (event.key === "Delete" || event.key === "Backspace") {
        event.preventDefault();
        remove(entry, false);
      } else if (Object.hasOwn(arrows, event.key)) {
        event.preventDefault();
        const [x, y] = arrows[event.key];
        const dx = x * picture.width / 100;
        const dy = y * picture.height / 100;
        draw(entry, event.shiftKey ? resized(entry.box, dx, dy) : moved(entry.box, dx, dy));
        change();
      }
    });
    if (focus) change();
  }

  add.addEventListener("click", () => {
    if (!picture || drag) return;
    const { width, height } = picture;
    const w = Math.max(1, width / 4);
    const h = Math.max(1, height / 5);
    addBox({ x: (width - w) / 2, y: (height - h) / 2, width: w, height: h });
  });

  stage.addEventListener("pointerdown", (event) => {
    if (!picture || drag || event.button !== 0) return;
    const target = event.target as HTMLElement;
    const entry = entries.find(({ button }) => button.contains(target));
    const rect = surface.getBoundingClientRect();
    if (!rect.width || !rect.height || (!entry && entries.length >= maxBoxes)) return;
    const scaleX = picture.width / rect.width;
    const scaleY = picture.height / rect.height;
    const x = event.clientX;
    const y = event.clientY;
    const start = entry?.box ?? { x: (x - rect.left) * scaleX, y: (y - rect.top) * scaleY, width: 0, height: 0 };
    event.preventDefault();
    stage.setPointerCapture(event.pointerId);
    if (entry) select(entry);
    drag = { id: event.pointerId, x, y, scaleX, scaleY, start, entry, resize: target.classList.contains("box-handle"), changed: false };
    begin();
  });

  function updateDrag(event: PointerEvent) {
    if (!picture || drag?.id !== event.pointerId) return;
    const { start, entry, scaleX, scaleY, resize } = drag;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    if (!drag.changed && Math.hypot(dx, dy) < (entry ? 1 : 4)) return;
    drag.changed = true;
    if (entry) {
      draw(entry, resize ? resized(start, dx * scaleX, dy * scaleY) : moved(start, dx * scaleX, dy * scaleY));
    } else {
      const box = boxFrom(start, { x: start.x + dx * scaleX, y: start.y + dy * scaleY }, picture.width, picture.height);
      draft.hidden = Math.hypot(dx, dy) < 4 || !box.width || !box.height;
      if (!draft.hidden) drawCropFrame(draft, pixelBox(box, picture.width, picture.height), picture);
      return box;
    }
  }

  stage.addEventListener("pointermove", updateDrag);
  stage.addEventListener("pointerup", (event) => {
    if (drag?.id !== event.pointerId) return;
    const box = updateDrag(event);
    const commit = box && !draft.hidden;
    drag = undefined;
    draft.hidden = true;
    if (commit) addBox(box);
    else change();
  });
  stage.addEventListener("lostpointercapture", (event) => {
    if (drag?.id !== event.pointerId) return;
    if (drag.entry) draw(drag.entry, drag.start);
    drag = undefined;
    draft.hidden = true;
    change();
  });

  function select(entry: Entry) {
    selected = entry;
    entry.button.focus({ preventScroll: true });
  }

  labelBoxes();
  return {
    get boxes() { return entries.map(({ box }) => box); },
    get selected() { return selected?.box; },
    get dragging() { return Boolean(drag); },
    show(size?: Dimensions, boxes: CropRect[] = []) {
      picture = size;
      drag = undefined;
      selected = undefined;
      draft.hidden = true;
      for (const { fill, button } of entries) {
        fill.remove();
        button.remove();
      }
      entries.length = 0;
      list.replaceChildren();
      for (const box of boxes) addBox(box, false);
      labelBoxes();
    },
  };
}
