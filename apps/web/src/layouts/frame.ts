const menu = document.querySelector<HTMLButtonElement>("#menu")!;
const kinds = document.querySelector<HTMLElement>("#kinds")!;

function showKinds(open: boolean) {
  menu.setAttribute("aria-expanded", String(open));
  kinds.toggleAttribute("data-closed", !open);
}

showKinds(false);
menu.hidden = false;
document.querySelector<HTMLElement>("#clear-data")!.hidden = false;
menu.addEventListener("click", () => showKinds(kinds.hasAttribute("data-closed")));
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && menu.offsetWidth && !kinds.hasAttribute("data-closed")) {
    showKinds(false);
    menu.focus();
  }
});

for (const link of kinds.querySelectorAll<HTMLAnchorElement>(".kind-link")) {
  const details = document.createElement("details");
  details.dataset.cat = link.dataset.cat;
  details.setAttribute("name", "tool-kinds");
  const summary = document.createElement("summary");
  summary.append(...Array.from(link.cloneNode(true).childNodes));
  summary.lastElementChild!.replaceWith(summary.lastElementChild!.firstElementChild!);
  link.replaceWith(details);
  details.append(summary, link);
}

kinds.addEventListener("toggle", (event) => {
  const details = event.target as HTMLDetailsElement;
  if (details.open) void import("./frame-actions").then(({ openKind }) => openKind(details)).catch(() => {});
}, true);

document.addEventListener("click", (event) => {
  if (event.defaultPrevented) return;
  const button = (event.target as Element).closest<HTMLButtonElement>(
    "[data-pin], [data-move], #edit-pins, #hide-pin-hint, #clear-data",
  );
  if (button) void import("./frame-actions").then(({ act }) => act(button)).catch(() => {});
});
