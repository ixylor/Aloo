import { describe, it, expect } from "vitest";
import { redactPlan, redactScale } from "../../apps/web/src/lib/pdf-redact";

const box = (page: number, x = 0.1, y = 0.1, width = 0.2, height = 0.1) => ({ page, x, y, width, height });

describe("planning a redaction", () => {
  it("turns only the pages with boxes into pictures, or every page when asked", () => {
    expect(redactPlan(4, [box(1), box(3), box(1, .5)], false)).toEqual({ pictures: [1, 3], boxes: new Map([[1, [box(1), box(1, .5)]], [3, [box(3)]]]) });
    expect(redactPlan(3, [box(0)], true).pictures).toEqual([0, 1, 2]);
  });
  it("refuses nothing to hide, pages that are not there, and boxes outside the page", () => {
    expect(() => redactPlan(3, [], false)).toThrow(/box/i);
    for (const bad of [box(3), box(-1), box(0.5), box(0, NaN), box(0, .1, .1, 0), box(0, 1.2)]) expect(() => redactPlan(3, [bad], false)).toThrow();
  });
  it("draws pages sharp enough to read, without running out of memory", () => {
    expect(redactScale({ width: 595, height: 842 })).toEqual({ width: 1653, height: 2339 });
    const huge = redactScale({ width: 5000, height: 7000 });
    expect(huge.width * huge.height).toBeLessThanOrEqual(24_000_000);
    expect(huge.width / huge.height).toBeCloseTo(5 / 7, 2);
  });
});
