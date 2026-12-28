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

// On the homepage these links switch the board, so nothing is listed twice.
if (!document.querySelector("#all-tools")) for (const link of kinds.querySelectorAll<HTMLAnchorElement>(".kind-link")) {
  const details = document.createElement("details");
  details.dataset.cat = link.dataset.cat;
  details.setAttribute("name", "tool-kinds");
  const summary = document.createElement("summary");
  summary.append(...Array.from(link.cloneNode(true).childNodes));
  summary.lastElementChild!.replaceWith(summary.lastElementChild!.firstElementChild!);
  link.replaceWith(details);
  details.append(summary, link);
}

const look = document.querySelector<HTMLButtonElement>("#look")!;
const root = document.documentElement;
function setLook(dark: boolean) {
  root.toggleAttribute("data-look", dark);
  if (dark) root.dataset.look = "dark";
  document.querySelector<HTMLLinkElement>("#dark")!.disabled = !dark;
  look.setAttribute("aria-checked", String(dark));
}
setLook(root.dataset.look === "dark");
look.hidden = false;
look.addEventListener("click", () => {
  const dark = root.dataset.look !== "dark";
  setLook(dark);
  try { if (dark) localStorage.setItem("alloo:look", "1"); else localStorage.removeItem("alloo:look"); } catch { /* Storage is optional. */ }
});
document.addEventListener("alloo:cleared", () => setLook(false));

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
