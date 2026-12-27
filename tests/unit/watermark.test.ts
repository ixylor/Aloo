import { describe, it, expect } from "vitest";
import { markPlaces, type MarkOptions, type MarkSpot } from "../../apps/web/src/lib/watermark";

const photo = { width: 1200, height: 800 };
/** width / height of the mark: text or a picture. */
const place = (options: Partial<MarkOptions> = {}, shape = 4, size = photo) =>
  markPlaces(size, shape, { spot: "bottom-right", size: 25, angle: 0, repeat: false, ...options });
/** The four corners of a mark, turned about its middle. */
const corners = ({ x, y, width, height, angle }: ReturnType<typeof place>[number]) => {
  const turn = angle * Math.PI / 180, c = Math.cos(turn), s = Math.sin(turn);
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => ({ x: x + a * width / 2 * c - b * height / 2 * s, y: y + a * width / 2 * s + b * height / 2 * c }));
};
const spots: MarkSpot[] = ["top-left", "top", "top-right", "left", "middle", "right", "bottom-left", "bottom", "bottom-right"];

describe("placing a watermark", () => {
  it("one mark: the asked share of the photo's width, keeping its shape, in the asked place", () => {
    for (const spot of spots) {
      const [mark, ...more] = place({ spot });
      expect(more).toEqual([]);
      expect(mark.width).toBeCloseTo(300, 6);
      expect(mark.height).toBeCloseTo(75, 6);
      expect(Math.sign(Math.round(mark.x - 600))).toBe(spot.includes("left") ? -1 : spot.includes("right") ? 1 : 0);
      expect(Math.sign(Math.round(mark.y - 400))).toBe(spot.includes("top") ? -1 : spot.includes("bottom") ? 1 : 0);
    }
  });

  it("a single mark is always whole and inside the photo, even turned, tall or very large", () => {
    for (const spot of spots) for (const angle of [0, 30, -45, 90, 180]) for (const shape of [.2, 1, 12]) for (const size of [5, 50, 100]) for (const dims of [photo, { width: 300, height: 2000 }]) {
      const [mark] = place({ spot, angle, size }, shape, dims);
      expect(mark.width / mark.height).toBeCloseTo(shape, 6);
      for (const { x, y } of corners(mark)) {
        expect(x).toBeGreaterThanOrEqual(-1e-6); expect(y).toBeGreaterThanOrEqual(-1e-6);
        expect(x).toBeLessThanOrEqual(dims.width + 1e-6); expect(y).toBeLessThanOrEqual(dims.height + 1e-6);
      }
    }
  });

  it("repeated marks cover the whole photo and do not overlap", () => {
    for (const angle of [0, -30, 45]) {
      const marks = place({ repeat: true, angle, size: 20 });
      expect(marks.length).toBeGreaterThan(8);
      expect(marks.length).toBeLessThanOrEqual(500);
      // No large empty area: every spot of the photo has a mark's middle nearby.
      for (let x = 0; x <= 1200; x += 60) for (let y = 0; y <= 800; y += 50) {
        expect(Math.min(...marks.map((mark) => Math.hypot(mark.x - x, mark.y - y))), `${angle} ${x},${y}`).toBeLessThan(300);
      }
      const turn = -angle * Math.PI / 180, flat = marks.map(({ x, y }) => ({ x: x * Math.cos(turn) - y * Math.sin(turn), y: x * Math.sin(turn) + y * Math.cos(turn) }));
      for (const [i, a] of flat.entries()) for (const b of flat.slice(i + 1)) {
        expect(Math.abs(a.x - b.x) >= marks[0].width - 1e-6 || Math.abs(a.y - b.y) >= marks[0].height - 1e-6).toBe(true);
      }
    }
  });

  it("stays bounded for tiny marks and refuses nonsense", () => {
    expect(place({ repeat: true, size: 1 }, 1).length).toBeLessThanOrEqual(500);
    for (const bad of [0, -1, NaN, Infinity]) expect(() => place({}, bad)).toThrow();
    expect(() => place({ size: 0 })).toThrow();
    expect(() => place({ angle: NaN })).toThrow();
  });
});
