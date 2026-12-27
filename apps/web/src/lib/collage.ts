export interface CollageCell {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface CollageLayout {
  id: string;
  name: string;
  cells: CollageCell[];
}

const rowsByCount = [[2], [2, 1], [2, 2], [2, 3], [3, 3], [2, 2, 3], [3, 2, 3], [3, 3, 3]];
const featuredByCount = [[1, 1], [1, 2], [1, 3], [1, 2, 2], [1, 2, 3], [1, 3, 3], [1, 3, 4], [1, 4, 4]];

function rowCells(rows: number[]): CollageCell[] {
  return rows.flatMap((columns, row) => Array.from({ length: columns }, (_, column) => ({
    x: column / columns, y: row / rows.length, width: 1 / columns, height: 1 / rows.length,
  })));
}

export function collageLayouts(count: number): CollageLayout[] {
  if (!Number.isInteger(count) || count < 2 || count > 9) return [];
  const rows = rowsByCount[count - 2];
  return [
    {
      id: "grid", name: count === 2 ? "Side by side" : count === 3 ? "Two above, one below" : "Photo rows",
      cells: rowCells(rows),
    },
    {
      id: "featured", name: count === 2 ? "One above the other" : count === 3 ? "One large, two small" : "Large photo on top",
      cells: rowCells(featuredByCount[count - 2]),
    },
  ];
}

export function placeCollage(cells: readonly CollageCell[], width: number, height: number, gap: number): CollageCell[] {
  const noRoom = "There is no room for the photos. Try a smaller gap.";
  if (![width, height, gap].every(Number.isSafeInteger) || width < 1 || height < 1 || gap < 0) {
    throw new Error("Choose a picture size and a gap of zero or more pixels.");
  }
  // Shared edges use the same rounded coordinate. Leave the gap just before
  // each edge, including the far edge of the picture.
  const edge = (fraction: number, length: number) => gap + Math.round(fraction * (length - gap));
  return cells.map(({ x, y, width: w, height: h }) => {
    const left = edge(x, width);
    const top = edge(y, height);
    const box = { x: left, y: top, width: edge(x + w, width) - gap - left, height: edge(y + h, height) - gap - top };
    if (!Object.values(box).every(Number.isSafeInteger) || box.width < 1 || box.height < 1 ||
      left < gap || top < gap || left + box.width > width - gap || top + box.height > height - gap) {
      throw new Error(noRoom);
    }
    return box;
  });
}
