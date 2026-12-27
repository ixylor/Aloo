import { fillSheets, sheetGrid, type Size, type Spacing } from "./print-sheet";

export const cardSize = { width: 85.6, height: 54 };
export const maxCards = 20;
export const maxCardCopies = 50;
export type Side = "front" | "back";
export type CardLayout = "beside" | "twoSided";
export interface CardPlace { card: number; side: Side; x: number; y: number }

export function cardSheets(cards: readonly { back: boolean; copies: number }[], paper: Size,
  { mode, gap, margin }: Spacing & { mode: CardLayout }): { paper: Size; pages: CardPlace[][] } {
  if (![paper.width, paper.height].every((n) => Number.isFinite(n) && n > 0)) {
    throw new RangeError("Enter a paper width and height greater than zero.");
  }
  if (![gap, margin].every((n) => Number.isFinite(n) && n >= 0)) {
    throw new RangeError("Enter a distance of zero or more.");
  }
  const { width, height } = cardSize, spacing = { gap, margin };
  const hasBack = cards.some(({ back, copies }) => back && copies > 0);
  const across = { width: width * 2 + gap, height };
  const down = { width, height: height * 2 + gap };
  const acrossGrid = sheetGrid(paper, across, spacing), downGrid = sheetGrid(paper, down, spacing);
  const sideBySide = acrossGrid.capacity >= downGrid.capacity;
  const pair = mode === "beside" && (hasBack || acrossGrid.capacity > 0 || downGrid.capacity > 0);
  const tile = pair ? (sideBySide ? across : down) : cardSize;
  const { columns, capacity } = sheetGrid(paper, tile, spacing);
  const pages: CardPlace[][] = [];
  for (const copies of fillSheets(cards.map((card) => card.copies), capacity)) {
    const usedColumns = Math.min(columns, copies.length), usedRows = Math.ceil(copies.length / columns);
    const left = (paper.width - usedColumns * tile.width - (usedColumns - 1) * gap) / 2;
    const top = (paper.height - usedRows * tile.height - (usedRows - 1) * gap) / 2;
    const fronts: CardPlace[] = [], backs: CardPlace[] = [];
    for (const [index, card] of copies.entries()) {
      const x = left + index % columns * (tile.width + gap);
      const y = top + Math.floor(index / columns) * (tile.height + gap);
      fronts.push({ card, side: "front", x, y });
      if (!cards[card].back) continue;
      if (mode === "twoSided") backs.push({ card, side: "back", x: paper.width - x - width, y });
      else fronts.push({ card, side: "back", x: x + (sideBySide ? width + gap : 0), y: y + (sideBySide ? 0 : height + gap) });
    }
    pages.push(fronts);
    if (mode === "twoSided" && hasBack) pages.push(backs);
  }
  return { paper, pages };
}
