export type TurnStep = "left" | "right" | "half" | "sideways" | "upsideDown";
export type TurnFilter = "all" | "wide" | "tall";
export type Turn = Readonly<{ quarters: 0 | 1 | 2 | 3; flipped: boolean }>;

export const noTurn: Turn = { quarters: 0, flipped: false };

export function addTurn({ quarters, flipped }: Turn, step: TurnStep): Turn {
  // The flip in this form happens before the rotation. Flipping the result
  // reverses the rotation and toggles the flip.
  switch (step) {
    case "left": return { quarters: ((quarters + 3) % 4) as Turn["quarters"], flipped };
    case "right": return { quarters: ((quarters + 1) % 4) as Turn["quarters"], flipped };
    case "half": return { quarters: ((quarters + 2) % 4) as Turn["quarters"], flipped };
    case "sideways": return { quarters: ((4 - quarters) % 4) as Turn["quarters"], flipped: !flipped };
    case "upsideDown": return { quarters: ((6 - quarters) % 4) as Turn["quarters"], flipped: !flipped };
  }
}

export function turnedSize({ quarters }: Turn, width: number, height: number) {
  return quarters % 2 ? { width: height, height: width } : { width, height };
}

export function turnMatrix({ quarters, flipped }: Turn, width: number, height: number):
  [number, number, number, number, number, number] {
  switch (quarters) {
    case 0: return flipped ? [-1, 0, 0, 1, width, 0] : [1, 0, 0, 1, 0, 0];
    case 1: return flipped ? [0, -1, -1, 0, height, width] : [0, 1, -1, 0, height, 0];
    case 2: return flipped ? [1, 0, 0, -1, 0, height] : [-1, 0, 0, -1, width, height];
    case 3: return flipped ? [0, 1, 1, 0, 0, 0] : [0, -1, 1, 0, 0, width];
  }
}

export function shouldTurn(filter: TurnFilter, width: number, height: number) {
  return filter === "all" || (filter === "wide" ? width > height : height > width);
}
