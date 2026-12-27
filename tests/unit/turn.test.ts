import { describe, it, expect } from "vitest";
import { addTurn, noTurn, shouldTurn, turnedSize, turnMatrix, type Turn, type TurnStep } from "../../apps/web/src/lib/turn";

const width = 5, height = 3;
type Spot = { x: number; y: number; w: number; h: number };
/** What each button does to one pixel of the picture on screen. */
const press: Record<TurnStep, (spot: Spot) => Spot> = {
  right: ({ x, y, w, h }) => ({ x: h - 1 - y, y: x, w: h, h: w }),
  left: ({ x, y, w, h }) => ({ x: y, y: w - 1 - x, w: h, h: w }),
  half: ({ x, y, w, h }) => ({ x: w - 1 - x, y: h - 1 - y, w, h }),
  sideways: ({ x, y, w, h }) => ({ x: w - 1 - x, y, w, h }),
  upsideDown: ({ x, y, w, h }) => ({ x, y: h - 1 - y, w, h }),
};
const steps = Object.keys(press) as TurnStep[];

/** Where the canvas matrix puts the middle of a pixel. */
function drawn(turn: Turn, x: number, y: number) {
  const [a, b, c, d, e, f] = turnMatrix(turn, width, height);
  const cx = x + .5, cy = y + .5;
  return { x: a * cx + c * cy + e - .5, y: b * cx + d * cy + f - .5 };
}

describe("turning and flipping", () => {
  it("any three presses in a row land every pixel where the person expects", () => {
    for (const first of steps) for (const second of steps) for (const third of steps) {
      const turn = [first, second, third].reduce<Turn>(addTurn, noTurn);
      for (let x = 0; x < width; x++) for (let y = 0; y < height; y++) {
        const wanted = [first, second, third].reduce<Spot>((spot, step) => press[step](spot), { x, y, w: width, h: height });
        expect(turnedSize(turn, width, height)).toEqual({ width: wanted.w, height: wanted.h });
        const got = drawn(turn, x, y);
        expect(got.x, `${first} ${second} ${third}`).toBeCloseTo(wanted.x, 10);
        expect(got.y, `${first} ${second} ${third}`).toBeCloseTo(wanted.y, 10);
      }
    }
  });

  it("knows when nothing has changed", () => {
    expect(["right", "right", "right", "right"].reduce<Turn>((turn, step) => addTurn(turn, step as TurnStep), noTurn)).toEqual(noTurn);
    expect(addTurn(addTurn(noTurn, "left"), "right")).toEqual(noTurn);
    expect(addTurn(addTurn(noTurn, "sideways"), "sideways")).toEqual(noTurn);
    expect(addTurn(addTurn(addTurn(noTurn, "sideways"), "upsideDown"), "half")).toEqual(noTurn);
  });

  it("turns only wide or only tall photos when asked", () => {
    expect(shouldTurn("all", 10, 10)).toBe(true);
    expect(shouldTurn("wide", 20, 10)).toBe(true);
    expect(shouldTurn("wide", 10, 20)).toBe(false);
    expect(shouldTurn("wide", 10, 10)).toBe(false);
    expect(shouldTurn("tall", 10, 20)).toBe(true);
    expect(shouldTurn("tall", 20, 10)).toBe(false);
  });
});
