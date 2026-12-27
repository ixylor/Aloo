import { boxFrom, keepInside, maxBoxes, pixelBox } from "../../lib/hide-details";
import { drawCropFrame, type CropRect } from "./crop-frame";

type Dimensions = Pick<CropRect, "width" | "height">;
type Entry<T> = { box: T; fill: HTMLElement; button: HTMLButtonElement; item: HTMLLIElement };
type Drag<T> = {
  id: number; x: number; y: number; scaleX: number; scaleY: number;
  start: CropRect; entry?: Entry<T>; resize: boolean; changed: boolean;
};

/** Shared pointer and keyboard editor for solid or patterned covers. */
export function editCoverBoxes<T extends CropRect = CropRect>({ stage, surface, add, limit, list, change, begin, marks }: {
  stage: HTMLElement;
  surface: HTMLElement;
  add: HTMLButtonElement;
  limit: HTMLElement;
  list: HTMLUListElement;
  change: () => void;
  begin: () => void;
  marks?: {
    maximum: number;
    label: (box: T, boxes: T[]) => string;
    render: (fill: HTMLElement, box: T) => void;
    select: (box?: T) => void;
    move: () => void;
  };
}) {
  const entries: Entry<T>[] = [];
  const maximum = marks?.maximum ?? maxBoxes;
  const draft = document.createElement("span");
  draft.className = "box-fill";
  draft.hidden = true;
  stage.append(draft);
  let picture: Dimensions | undefined;
  let drag: Drag<T> | undefined;
  let selected: Entry<T> | undefined;

  function draw(entry: Entry<T>, box: CropRect) {
    if (!picture) return;
    entry.box = { ...entry.box, ...box };
    const area = marks ? box : pixelBox(box, picture.width, picture.height);
    drawCropFrame(entry.fill, area, picture);
    const { style } = entry.button;
    style.setProperty("--x", `${area.x / picture.width * 100}%`);
    style.setProperty("--y", `${area.y / picture.height * 100}%`);
    style.setProperty("--w", `${area.width / picture.width * 100}%`);
    style.setProperty("--h", `${area.height / picture.height * 100}%`);
    marks?.render(entry.fill, entry.box);
  }

  function labelBoxes() {
    for (const [index, entry] of entries.entries()) {
      const label = marks?.label(entry.box, entries.map(({ box }) => box)) ?? `Box ${index + 1}`;
      entry.button.setAttribute("aria-label", label);
      entry.item.firstElementChild!.textContent = `Remove ${label.toLowerCase()}`;
    }
    list.hidden = entries.length === 0;
    add.disabled = entries.length >= maximum;
    limit.hidden = !add.disabled;
  }

  function remove(entry: Entry<T>, fromList: boolean) {
    if (drag) return;
    const index = entries.indexOf(entry);
    entries.splice(index, 1);
    entry.fill.remove();
    entry.button.remove();
    entry.item.remove();
    labelBoxes();
    const next = entries[index] ?? entries[index - 1];
    const focus = fromList ? next?.item.querySelector("button") : next?.button;
    if (selected === entry) {
      selected = next;
      marks?.select(next?.box);
    }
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

  function addBox(box: T, focus = true) {
    if (entries.length >= maximum) return;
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
    button.addEventListener("focus", () => {
      if (selected === entry) return;
      selected = entry;
      marks?.select(entry.box);
    });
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
    if (marks || !picture || drag) return;
    const { width, height } = picture;
    const w = Math.max(1, width / 4);
    const h = Math.max(1, height / 5);
    addBox({ x: (width - w) / 2, y: (height - h) / 2, width: w, height: h } as T);
  });

  stage.addEventListener("pointerdown", (event) => {
    if (!picture || drag || event.button !== 0) return;
    const target = event.target as HTMLElement;
    const entry = entries.find(({ button }) => button.contains(target));
    const rect = surface.getBoundingClientRect();
    if (!rect.width || !rect.height || (!entry && (marks || entries.length >= maximum))) return;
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
      marks?.move();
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
    const changed = drag.changed;
    drag = undefined;
    draft.hidden = true;
    if (commit) addBox(box as T);
    else if (marks && !changed) begin();
    else change();
  });
  stage.addEventListener("lostpointercapture", (event) => {
    if (drag?.id !== event.pointerId) return;
    if (drag.entry) draw(drag.entry, drag.start);
    drag = undefined;
    draft.hidden = true;
    change();
  });

  function select(entry: Entry<T>) {
    const different = selected !== entry;
    selected = entry;
    entry.button.focus({ preventScroll: true });
    if (different) marks?.select(entry.box);
  }

  labelBoxes();
  return {
    get boxes() { return entries.map(({ box }) => box); },
    get selected() { return selected?.box; },
    get dragging() { return Boolean(drag); },
    addBox,
    updateSelected(box: T) {
      if (!selected) return;
      draw(selected, box);
      change();
    },
    show(size?: Dimensions, boxes: T[] = []) {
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
