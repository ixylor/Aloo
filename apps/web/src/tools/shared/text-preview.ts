/** Shows rows as a table; with `named`, the first row is the column names. */
export function renderTable(container: HTMLElement, rows: string[][], named: boolean) {
  const table = document.createElement("table");
  const makeRow = (cells: string[], tag: "th" | "td") => {
    const row = document.createElement("tr");
    for (const text of cells) {
      const cell = document.createElement(tag);
      if (tag === "th") cell.scope = "col";
      cell.textContent = text;
      row.append(cell);
    }
    return row;
  };
  if (named && rows.length) {
    const head = document.createElement("thead");
    head.append(makeRow(rows[0], "th"));
    table.append(head);
  }
  const body = document.createElement("tbody");
  body.append(...rows.slice(named ? 1 : 0).map((cells) => makeRow(cells, "td")));
  table.append(body);
  container.replaceChildren(table);
}
