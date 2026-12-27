(() => {
  try {
    const nav = document.querySelector("#usage");
    const { current: id, name } = nav.dataset;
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
      usage[id] = { n: (Number(usage[id]?.n) || 0) + 1, t: Date.now(), name };
      try { localStorage.setItem(key, JSON.stringify(usage)); } catch { /* Show the current use anyway. */ }
    }
    // Names are saved with the counts, so pages don't have to carry the list of all tools.
    const ranked = Object.entries(usage)
      .filter(([tool, use]) => /^[a-z\d-]+$/.test(tool) && use?.n > 0 && typeof use.name === "string")
      .sort(([, a], [, b]) => b.n - a.n || b.t - a.t);
    for (const [tool, use] of ranked.slice(0, 6)) {
      const link = document.createElement("a");
      link.href = "/" + tool;
      link.textContent = use.name;
      if (tool === id) link.setAttribute("aria-current", "page");
      nav.append(link);
    }
    nav.hidden = !nav.firstElementChild;
  } catch {
    // Keep the row hidden when browser storage is unavailable.
  }
})();
