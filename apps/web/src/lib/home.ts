const search = document.querySelector<HTMLElement>("#tool-search")!;
const query = document.querySelector<HTMLInputElement>("#query")!;
const picker = document.querySelector<HTMLInputElement>("#home-file")!;
const box = search.querySelector("form")!;
let file: File | undefined;

type Actions = typeof import("./home-actions");
let loading: Promise<Actions> | undefined;
function use(action: (actions: Actions) => unknown, fallback?: () => void) {
  // One shared load, so typing and then pressing Enter happen in that order.
  loading ??= import("./home-actions").catch((error) => {
    loading = undefined;
    throw error;
  });
  void loading.then(action).catch(() => {
    if (fallback) { fallback(); return; }
    const status = document.querySelector<HTMLElement>("#search-status")!;
    status.textContent = "Search could not load. Check your connection, or pick a tool from the list below.";
    status.hidden = false;
  });
}

function select(chosen: File) {
  file = chosen;
  use((actions) => actions.selectFile(chosen));
}

query.addEventListener("input", () => use((actions) => actions.searchTools()));
// The words to search are ready by the time the first letter is typed.
query.addEventListener("focus", () => {
  // On a phone the box now takes the screen, until Close. It must not depend on where the focus is:
  // pressing a tool moves the focus, and the tool would slip away from under the finger.
  box.dataset.used = "";
  use((actions) => actions.getReady(), () => {});
});
picker.addEventListener("change", () => {
  if (picker.files?.[0]) select(picker.files[0]);
  picker.value = "";
});
search.addEventListener("dragover", (event) => {
  if (!event.dataTransfer?.types.includes("Files")) return;
  event.preventDefault();
  box.dataset.drag = "";
});
search.addEventListener("dragleave", () => { delete box.dataset.drag; });
search.addEventListener("drop", (event) => {
  delete box.dataset.drag;
  const chosen = event.dataTransfer?.files[0];
  if (!chosen) return;
  event.preventDefault();
  select(chosen);
});
box.addEventListener("reset", () => {
  query.blur();
  delete box.dataset.used;
  // The field is emptied just after this event.
  setTimeout(() => use((actions) => actions.searchTools()));
});
box.addEventListener("submit", (event) => {
  event.preventDefault();
  use((actions) => actions.openFirst());
});
search.querySelector("#file-details button")!.addEventListener("click", () => {
  file = undefined;
  use((actions) => actions.removeFile());
});
document.querySelector<HTMLElement>(".shell")!.addEventListener("click", (event) => {
  const link = (event.target as Element).closest("a");
  const chosen = file;
  if (!link || !chosen || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey
    || link.origin !== location.origin || link.hash || link.pathname === "/") return;
  event.preventDefault();
  use((actions) => actions.openWithFile(link, chosen), () => location.assign(link.href));
});
