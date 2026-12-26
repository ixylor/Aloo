(() => {
  try {
    const nav = document.querySelector("#usage");
    const tools = JSON.parse(nav.dataset.tools);
    const id = nav.dataset.current;
    const key = "alloo:usage";
    const usage = JSON.parse(localStorage.getItem(key) || "{}");
    if (id) {
      usage[id] = { n: (Number(usage[id]?.n) || 0) + 1, t: Date.now() };
      localStorage.setItem(key, JSON.stringify(usage));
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