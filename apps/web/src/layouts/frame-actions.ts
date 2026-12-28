type Pin = [id: string, name: string, kind: string];
type State = {
  pins: Pin[];
  render(editRow?: (row: HTMLElement, position: number) => HTMLElement): void;
  save(): void;
  say(message: string): void;
  focusPin(id: string, wasPinned: boolean): void;
  validId(id: unknown): id is string;
  validName(name: unknown): name is string;
  validKind(kind: unknown): kind is string;
};

const state = {} as State;
document.dispatchEvent(new CustomEvent("alloo:pin-state", { detail: state }));
const { pins, say } = state;
const all = document.querySelector("#all-tools");
const pinsNav = document.querySelector<HTMLElement>("#pins")!;
const edit = document.querySelector<HTMLButtonElement>("#edit-pins")!;
const icons = document.querySelector<HTMLElement>("#usage")!.dataset.icons;
let editing = false;

function editRow(row: HTMLElement, position: number) {
  const { name } = row.dataset;
  const pin = row.querySelector("button")!;
  const arrow = (direction: string, disabled: boolean) => {
    const button = pin.cloneNode(true) as HTMLButtonElement;
    button.removeAttribute("data-pin");
    button.dataset.move = direction;
    button.setAttribute("aria-label", `Move ${name} ${direction}`);
    button.querySelector("use")!.setAttribute("href", direction === "down" ? "#i-down" : icons + "#i-up");
    button.disabled = disabled;
    button.hidden = false;
    return button;
  };
  const label = document.createElement("span");
  label.className = "grow";
  label.textContent = name!;
  row.firstElementChild!.replaceWith(label, arrow("up", position === 0), arrow("down", position === pins.length - 1));
  return row;
}

function render() {
  if (!pins.length) editing = false;
  pinsNav.toggleAttribute("data-editing", editing);
  edit.textContent = editing ? "Done" : "Edit";
  state.render(editing ? editRow : undefined);
}

async function togglePin(button: HTMLButtonElement, item: HTMLElement) {
  const { id, name } = item.dataset;
  if (!state.validId(id) || !state.validName(name)) return;
  const index = pins.findIndex(([pin]) => pin === id);
  if (index >= 0) pins.splice(index, 1);
  else {
    if (pins.length >= 8) { say("You can pin 8 tools. Unpin one first."); return; }
    const kind = item.dataset.cat || all?.querySelector<HTMLElement>(`[data-id="${id}"]`)?.dataset.cat
      || await (await import("./kind-list")).findKind(id);
    if (!state.validKind(kind) || !button.isConnected) return;
    if (pins.length >= 8) { say("You can pin 8 tools. Unpin one first."); return; }
    if (pins.some(([pin]) => pin === id)) return;
    pins.push([id, name, kind]);
  }
  state.save();
  render();
  if (!button.isConnected) state.focusPin(id, index >= 0);
}

function movePin(direction: string, id: string | undefined) {
  const from = pins.findIndex(([pin]) => pin === id);
  const to = from + (direction === "up" ? -1 : 1);
  if (from < 0 || to < 0 || to >= pins.length) return;
  const [moved] = pins.splice(from, 1);
  pins.splice(to, 0, moved);
  state.save();
  render();
  const row = pinsNav.querySelector("ul")!.children[to];
  const button = row.querySelector<HTMLButtonElement>(`[data-move="${direction}"]:enabled`)
    ?? row.querySelector<HTMLButtonElement>("[data-move]:enabled");
  button?.focus();
  say(`${moved[1]} is now ${to + 1} of ${pins.length}.`);
}

async function clear(button: HTMLButtonElement) {
  if (button.disabled) return;
  button.disabled = true;
  const status = document.querySelector("#clear-status")!;
  try {
    const { clearSavedData } = await import("../lib/saved-data");
    await clearSavedData();
    editing = false;
    pinsNav.removeAttribute("data-editing");
    edit.textContent = "Edit";
    document.dispatchEvent(new Event("alloo:cleared"));
    status.textContent = "Saved data cleared.";
  } catch {
    status.textContent = "Some data could not be cleared. Close any other Alloo tabs and try again.";
  } finally {
    button.disabled = false;
  }
}

export async function act(button: HTMLButtonElement) {
  if (!button.isConnected) return;
  if (button.id === "clear-data") return clear(button);
  if (button.id === "edit-pins") {
    editing = !editing;
    render();
    return;
  }
  if (button.id === "hide-pin-hint") {
    state.save();
    render();
    return;
  }
  const item = button.closest<HTMLElement>("[data-id]");
  if (!item) return;
  if (button.dataset.move) movePin(button.dataset.move, item.dataset.id);
  else await togglePin(button, item);
}

export async function openKind(details: HTMLDetailsElement) {
  if (!details.open) return;
  for (const other of details.parentElement!.querySelectorAll<HTMLDetailsElement>("details[open]")) {
    if (other !== details) other.open = false;
  }
  const link = details.querySelector(".kind-link");
  if (!link || details.dataset.loading) return;
  details.dataset.loading = "true";
  const cat = details.dataset.cat!;
  try {
    const list = (await import("./kind-list")).kindList(cat);
    link.replaceWith(list);
    list.dispatchEvent(new Event("alloo:rows", { bubbles: true }));
  } finally {
    delete details.dataset.loading;
  }
}
