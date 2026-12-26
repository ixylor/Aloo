import { describe, it, expect } from "vitest";
import { sizeProblem, validPixels } from "../../apps/web/src/tools/resize-image/settings";

describe("resize size checks", () => {
  it("accepts normal sizes", () => {
    expect(sizeProblem({ width: 600, height: 450 }, "px")).toBeNull();
    expect(validPixels({ width: 6000, height: 5000 })).toBe(true);
  });
  it("caps total pixels, not only each side (a 400% enlargement can't freeze a phone)", () => {
    expect(validPixels({ width: 16000, height: 12000 })).toBe(false);
    expect(sizeProblem({ width: 16000, height: 12000 }, "percent")).toMatch(/32 megapixels/);
  });
  it("speaks the units the person typed", () => {
    expect(sizeProblem({ width: NaN, height: NaN }, "cm", 300)).toMatch(/centimetres/);
    expect(sizeProblem({ width: 413, height: 531 }, "cm", 0)).toMatch(/DPI/);
    expect(sizeProblem({ width: 0, height: 0 }, "percent")).toMatch(/percent/);
    expect(sizeProblem({ width: 0, height: 10 }, "px")).toMatch(/whole pixels/);
  });
});
