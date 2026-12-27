import { describe, it, expect } from "vitest";
import { labelSheets, labelSizes, splitLabels } from "../../apps/web/src/lib/labels";

describe("reading the list", () => {
  it("one label per line, or blocks with an empty line between them", () => {
    expect(splitLabels(" Asha Sharma \n\nRavi Kumar\r\n  \n", "lines")).toEqual([["Asha Sharma"], ["Ravi Kumar"]]);
    expect(splitLabels("Asha Sharma\n12 MG Road\nPune 411001\n\n\r\n  \nRavi Kumar\n Delhi ", "blocks"))
      .toEqual([["Asha Sharma", "12 MG Road", "Pune 411001"], ["Ravi Kumar", "Delhi"]]);
    expect(splitLabels(" \n\n ", "blocks")).toEqual([]);
  });
});

describe("placing labels on A4", () => {
  const size = { width: 63.5, height: 33.9, columns: 3, rows: 8, gapX: 2.5, gapY: 0 };

  it("centres the grid, fills across then down, and starts a new sheet when one is full", () => {
    const sheets = labelSheets(25, size, {});
    expect(sheets.map((sheet) => sheet.length)).toEqual([24, 1]);
    const [first, second, , fourth] = sheets[0];
    expect(first.label).toBe(0);
    expect(first.x).toBeCloseTo((210 - 3 * 63.5 - 5) / 2);
    expect(first.y).toBeCloseTo((297 - 8 * 33.9) / 2);
    expect(second.x - first.x).toBeCloseTo(66);
    expect(fourth.x).toBeCloseTo(first.x);
    expect(fourth.y - first.y).toBeCloseTo(33.9);
    expect(sheets[1][0]).toEqual({ ...first, label: 24 });
  });

  it("can start part-way down a used sheet, only on the first one, and repeat each label", () => {
    const sheets = labelSheets(12, size, { startAt: 4, copies: 2 });
    expect(sheets.map((sheet) => sheet.length)).toEqual([21, 3]);
    expect(sheets[0][0].x).toBeCloseTo(7.25);
    expect(sheets[0][0].y).toBeCloseTo((297 - 8 * 33.9) / 2 + 33.9);
    expect(sheets[0].slice(0, 4).map(({ label }) => label)).toEqual([0, 0, 1, 1]);
    expect(sheets[1][0].y).toBeCloseTo((297 - 8 * 33.9) / 2);
  });

  it("moves everything for a printer that is a little off", () => {
    const [plain] = labelSheets(1, size, {}), [moved] = labelSheets(1, size, { moveX: 1.5, moveY: -2 });
    expect(moved[0].x - plain[0].x).toBeCloseTo(1.5);
    expect(moved[0].y - plain[0].y).toBeCloseTo(-2);
  });

  it("refuses what can't be printed", () => {
    expect(() => labelSheets(1, { ...size, columns: 4 }, {})).toThrow(/fit/i);
    expect(() => labelSheets(1, { ...size, width: 0 }, {})).toThrow();
    expect(() => labelSheets(1, { ...size, rows: 2.5 }, {})).toThrow();
    expect(() => labelSheets(1, size, { startAt: 25 })).toThrow(/1 to 24/);
    expect(() => labelSheets(1, size, { copies: 0 })).toThrow();
    expect(() => labelSheets(5000, size, {})).toThrow(/50 sheets/);
    expect(labelSheets(0, size, {})).toEqual([]);
  });

  it("offers ready sizes that all fit the paper, small to large", () => {
    expect(labelSizes.length).toBeGreaterThanOrEqual(5);
    for (const item of labelSizes) {
      const count = item.columns * item.rows;
      expect(item.name).toContain(String(count));
      expect(labelSheets(count, item, {})).toHaveLength(1);
    }
  });
});
