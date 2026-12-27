import { describe, it, expect } from "vitest";
import { boxFrom, coverPixels, keepInside } from "../../apps/web/src/lib/hide-details";

const width = 40, height = 30;
/** Every pixel different, so anything left behind shows. */
function picture() {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) data.set([i % 251, (i * 7) % 253, (i * 13) % 255, i % 5 ? 255 : 90], i * 4);
  return data;
}
const at = (data: Uint8ClampedArray, x: number, y: number) => [...data.slice((y * width + x) * 4, (y * width + x) * 4 + 4)];
const box = { x: 5, y: 4, width: 20, height: 12 };
const inside = (x: number, y: number) => x >= box.x && x < box.x + box.width && y >= box.y && y < box.y + box.height;

describe("hiding part of a picture", () => {
  it("replaces every pixel in the box, see-through ones too, and touches nothing outside it", () => {
    for (const [style, colour] of [["black", [0, 0, 0, 255]], ["white", [255, 255, 255, 255]]] as const) {
      const before = picture(), data = picture();
      coverPixels(data, width, height, box, style);
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        expect(at(data, x, y), `${style} ${x},${y}`).toEqual(inside(x, y) ? [...colour] : at(before, x, y));
      }
    }
  });

  it("squares: at most eight across the longer side, each one flat colour, nothing taken from outside", () => {
    const before = picture(), data = picture();
    coverPixels(data, width, height, box, "squares");
    const colours = new Set<string>();
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      if (inside(x, y)) colours.add(at(data, x, y).join()); else expect(at(data, x, y)).toEqual(at(before, x, y));
    }
    expect(colours.size).toBeLessThanOrEqual(8 * 5);
    expect(colours.size).toBeGreaterThan(1);
    // Changing what is outside must not change the squares.
    const other = picture(); for (let i = 0; i < 4 * width * 3; i++) other[i] = 255;
    coverPixels(other, width, height, box, "squares");
    expect(at(other, 10, 8)).toEqual(at(data, 10, 8));
  });

  it("covers part-way pixels fully and stops at the edge of the picture", () => {
    const data = picture();
    coverPixels(data, width, height, { x: 4.6, y: 3.2, width: 10.1, height: 5.1 }, "black");
    for (const [x, y] of [[4, 3], [14, 8]]) expect(at(data, x, y)).toEqual([0, 0, 0, 255]);
    expect(() => coverPixels(picture(), width, height, { x: -5, y: -5, width: 400, height: 400 }, "black")).not.toThrow();
    for (const bad of [{ ...box, width: 0 }, { ...box, x: NaN }, { ...box, x: 100 }]) expect(() => coverPixels(picture(), width, height, bad, "black")).toThrow();
  });
});

describe("moving boxes", () => {
  it("makes a box from a drag in any direction, inside the picture", () => {
    expect(boxFrom({ x: 30, y: 20 }, { x: 10, y: 5 }, width, height)).toEqual({ x: 10, y: 5, width: 20, height: 15 });
    expect(boxFrom({ x: 30, y: 20 }, { x: 99, y: -9 }, width, height)).toEqual({ x: 30, y: 0, width: 10, height: 20 });
  });
  it("keeps a moved box whole and inside", () => {
    expect(keepInside({ x: 35, y: -4, width: 20, height: 12 }, width, height)).toEqual({ x: 20, y: 0, width: 20, height: 12 });
    expect(keepInside({ x: 0, y: 0, width: 400, height: 1 }, width, height)).toEqual({ x: 0, y: 0, width: 40, height: 1 });
  });
});
