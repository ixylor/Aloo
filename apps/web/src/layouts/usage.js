(() => {
  const get = (id) => document.getElementById(id);
  const pinsNav = get("pins"), usageNav = get("usage"), hint = get("pin-hint");
  const { current, name, cat, icons } = usageNav.dataset;
  const pinsKey = "alloo:pins", usageKey = "alloo:usage";
  const read = (key) => {
    try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
  };
  const write = (key, value) => {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* Storage is optional. */ }
  };
  const validId = (id) => typeof id === "string" && /^[a-z\d-]+$/.test(id);
  const validName = (name) => typeof name === "string" && name.trim() && name.length <= 60 && !/[<>\x00-\x1f]/.test(name);
  const validKind = (kind) => ["images", "pdf", "files", "security", "text", "everyday"].includes(kind);
  const saved = read(pinsKey);
  const pins = [];
  let showHint = !Array.isArray(saved) || saved.length !== 0;
  if (Array.isArray(saved)) {
    for (const entry of saved) {
      if (pins.length === 8) break;
      if (Array.isArray(entry) && entry.length === 3 && validId(entry[0]) && validName(entry[1])
        && validKind(entry[2]) && !pins.some(([id]) => id === entry[0])) pins.push(entry);
    }
  }
  const counted = read(usageKey);
  let usage = counted && Object.getPrototypeOf(counted) === Object.prototype ? counted : {};
  if (current) {
    usage[current] = { n: (Number(usage[current]?.n) || 0) + 1, t: Date.now(), name, cat };
    write(usageKey, usage);
  }

  const line = get("tool-line").content.firstElementChild;
  const setPin = (button, pinned, name) => {
    // The name says what it does; the tool's name is its description, so it is never taken for the tool's own button.
    const label = pinned ? "Unpin" : "Pin";
    button.setAttribute("aria-label", label);
    button.title = label + " " + name;
    button.querySelector("svg").classList.toggle("on", pinned);
    const caption = button.querySelector("span");
    if (caption) caption.textContent = pinned ? "Pinned" : "Pin";
    button.hidden = false;
  };
  function row([id, name, cat]) {
    const item = line.cloneNode(true);
    Object.assign(item.dataset, { id, name, cat: cat ?? "" });
    const link = item.firstElementChild;
    link.href = "/" + id;
    if (id === current) link.setAttribute("aria-current", "page");
    if (validKind(cat)) {
      const icon = document.createElement("span");
      icon.className = "ico";
      icon.dataset.cat = cat;
      const svg = item.querySelector("svg").cloneNode(true);
      svg.querySelector("use").setAttribute("href", icons + "#" + id);
      icon.append(svg);
      link.append(icon);
    }
    link.append(name);
    return item;
  }
  function sync(root = document) {
    root.querySelectorAll("[data-pin]").forEach((button) => {
      const { id, name } = button.closest("[data-id]").dataset;
      setPin(button, pins.some(([pin]) => pin === id), name);
    });
  }
  function render(editRow) {
    hint.hidden = !showHint || pins.length > 0 || Object.keys(usage).length > 4;
    pinsNav.hidden = !pins.length;
    pinsNav.querySelector("ul").replaceChildren(...pins.map((pin, i) => editRow ? editRow(row(pin), i) : row(pin)));
    const mostUsed = Object.entries(usage)
      .filter(([id, use]) => validId(id) && use?.n > 0 && validName(use.name) && !pins.some(([pin]) => pin === id))
      .sort(([, a], [, b]) => b.n - a.n || b.t - a.t)
      .slice(0, 4);
    usageNav.querySelector("ul").replaceChildren(...mostUsed.map(([id, use]) => row([id, use.name, use.cat])));
    usageNav.hidden = !mostUsed.length;
    sync();
  }
  function save() {
    showHint = false;
    write(pinsKey, pins);
  }
  let timer;
  function say(message) {
    const note = get("frame-note");
    note.textContent = message;
    clearTimeout(timer);
    timer = setTimeout(() => { note.textContent = ""; }, 4000);
  }
  function focusPin(id, wasPinned) {
    const nav = wasPinned ? usageNav : pinsNav;
    const button = nav.querySelector(`[data-id="${id}"] [data-pin]`);
    (button ?? (pins.length ? get("edit-pins") : document.querySelector(".side a.btn"))).focus();
  }
  // The homepage lists every tool, so its pins are added here instead of in the page.
  document.querySelectorAll("#all-tools .tool").forEach((item) => {
    const link = item.firstElementChild;
    Object.assign(item.dataset, { id: link.pathname.slice(1), name: link.textContent.trim(), cat: item.closest("[data-cat]").dataset.cat });
    item.append(line.lastElementChild.cloneNode(true));
  });
  document.addEventListener("click", (event) => {
    const button = event.target.closest("[data-pin]");
    if (!button || pinsNav.hasAttribute("data-editing")) return;
    const { id, name, cat } = button.closest("[data-id]").dataset;
    if (!validId(id) || !validName(name) || !validKind(cat)) return;
    event.preventDefault();
    const index = pins.findIndex(([pin]) => pin === id);
    if (index >= 0) pins.splice(index, 1);
    else if (pins.length < 8) pins.push([id, name, cat]);
    else { say("You can pin 8 tools. Unpin one first."); return; }
    save();
    render();
    if (!button.isConnected) focusPin(id, index >= 0);
  });
  document.addEventListener("alloo:pin-state", ({ detail }) => Object.assign(detail, {
    pins, render, save, say, focusPin, validId, validName, validKind,
  }));
  document.addEventListener("alloo:rows", (event) => sync(event.target));
  document.addEventListener("alloo:cleared", () => {
    pins.length = 0;
    usage = {};
    showHint = false;
    render();
  });
  render();
})();
