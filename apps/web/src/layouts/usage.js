(() => {
  try {
    const nav = document.querySelector("#usage");
    const tools = JSON.parse(nav.dataset.tools);
    const id = nav.dataset.current;
    const key = "alloo:usage";
    let usage = {};
    try {
      const saved = localStorage.getItem(key);
      if (saved !== null) {
        const parsed = JSON.parse(saved);
        if (parsed === null || Object.getPrototypeOf(parsed) !== Object.prototype) {
          throw new TypeError("Invalid tool usage data");
        }
        usage = parsed;
      }
    } catch {
      try { localStorage.removeItem(key); } catch { /* Storage may be unavailable. */ }
    }
    if (id) {
      usage[id] = { n: (Number(usage[id]?.n) || 0) + 1, t: Date.now() };
      try { localStorage.setItem(key, JSON.stringify(usage)); } catch { /* Show the current use anyway. */ }
    }
    const ranked = tools.filter(([tool]) => usage[tool]?.n > 0)
      .sort(([a], [b]) => usage[b].n - usage[a].n || usage[b].t - usage[a].t);
    for (const [tool, name, route] of ranked.slice(0, 6)) {
      const link = document.createElement("a");
      link.href = route;
      link.textContent = name;
      if (tool === id) link.setAttribute("aria-current", "page");
      nav.append(link);
    }
    nav.hidden = !nav.firstElementChild;
  } catch {
    // Keep the row hidden when browser storage is unavailable.
  }
})();
