import { describe, it, expect } from "vitest";
import { joinPlan, shapeBox, splitGrid } from "../../apps/web/src/lib/picture-cuts";

describe("splitting a picture", () => {
  it("cuts into parts that use every pixel once, left to right then down", () => {
    const parts = splitGrid(1001, 700, { columns: 3, rows: 2 });
    expect(parts).toHaveLength(6);
    expect(parts[0]).toEqual({ x: 0, y: 0, width: 334, height: 350 });
    expect(parts.reduce((sum, part) => sum + part.width * part.height, 0)).toBe(1001 * 700);
    for (const row of [0, 1]) for (const column of [1, 2]) expect(parts[row * 3 + column].x).toBe(parts[row * 3 + column - 1].x + parts[row * 3 + column - 1].width);
    expect(Math.max(...parts.map((part) => part.width)) - Math.min(...parts.map((part) => part.width))).toBeLessThanOrEqual(1);
  });
  it("can make square parts, cutting the same amount off both sides", () => {
    const parts = splitGrid(1000, 700, { columns: 3, rows: 1, square: true });
    expect(parts.every((part) => part.width === part.height)).toBe(true);
    expect(parts[0].width).toBe(333);
    expect(parts[0].y).toBe(183);
    expect(splitGrid(300, 1000, { columns: 3, rows: 3, square: true })[0]).toEqual({ x: 0, y: 350, width: 100, height: 100 });
  });
  it("refuses more parts than pixels, or an unreasonable number", () => {
    for (const grid of [{ columns: 0, rows: 1 }, { columns: 1, rows: 1 }, { columns: 11, rows: 1 }, { columns: 2.5, rows: 1 }]) expect(() => splitGrid(500, 500, grid)).toThrow();
    expect(() => splitGrid(2, 2, { columns: 3, rows: 1 })).toThrow();
  });
});

describe("joining pictures", () => {
  const sizes = [{ width: 400, height: 200 }, { width: 300, height: 300 }];
  it("side by side: same height, own shape, a gap between and none around", () => {
    expect(joinPlan(sizes, { direction: "across", gap: 10 })).toEqual({ width: 600 + 10 + 300, height: 300, places: [{ x: 0, y: 0, width: 600, height: 300 }, { x: 610, y: 0, width: 300, height: 300 }] });
  });
  it("one below the other: same width", () => {
    expect(joinPlan(sizes, { direction: "down", gap: 0 })).toEqual({ width: 400, height: 200 + 400, places: [{ x: 0, y: 0, width: 400, height: 200 }, { x: 0, y: 200, width: 400, height: 400 }] });
  });
  it("shrinks everything together when the result would be too large", () => {
    const plan = joinPlan(Array.from({ length: 8 }, () => ({ width: 8000, height: 6000 })), { direction: "across", gap: 0 });
    expect(Math.max(plan.width, plan.height)).toBeLessThanOrEqual(16000);
    expect(plan.width * plan.height).toBeLessThanOrEqual(32_000_000);
    expect(plan.places[0].width / plan.places[0].height).toBeCloseTo(4 / 3, 1);
    const last = plan.places.at(-1)!;
    expect(last.x + last.width).toBe(plan.width);
  });
  it("needs two pictures", () => { expect(() => joinPlan(sizes.slice(0, 1), { direction: "across", gap: 0 })).toThrow(); });
});

describe("round and shaped crops", () => {
  it("keeps the largest centred square for round shapes, and the whole picture for rounded corners", () => {
    expect(shapeBox(1000, 600, "circle")).toEqual({ x: 200, y: 0, width: 600, height: 600 });
    expect(shapeBox(601, 1000, "heart")).toEqual({ x: 0, y: 199, width: 601, height: 601 });
    expect(shapeBox(1000, 600, "rounded")).toEqual({ x: 0, y: 0, width: 1000, height: 600 });
    expect(shapeBox(1000, 600, "oval")).toEqual({ x: 0, y: 0, width: 1000, height: 600 });
  });
});
