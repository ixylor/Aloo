import { describe, it, expect } from "vitest";
import { checkPhoto } from "../../apps/web/src/lib/photo-check";

const rule = { widthPx: 350, heightPx: 450, minKB: 20, maxKB: 50 };
const good = { type: "jpeg", width: 350, height: 450, bytes: 30_000 };
const failed = (photo: Partial<typeof good>) => checkPhoto({ ...good, ...photo }, rule).filter((item) => !item.ok).map((item) => item.id);

describe("checking a photo against a form's rules", () => {
  it("passes a photo that matches, and names every check", () => {
    const list = checkPhoto(good, rule);
    expect(list.map((item) => item.id)).toEqual(["type", "size", "weight"]);
    expect(list.every((item) => item.ok)).toBe(true);
    expect(list[1].text).toContain("350 × 450");
  });
  it("says what is wrong, with the number found and the number asked for", () => {
    expect(failed({ type: "png" })).toEqual(["type"]);
    expect(failed({ width: 700, height: 900 })).toEqual(["size"]);
    expect(failed({ bytes: 80_000 })).toEqual(["weight"]);
    expect(failed({ bytes: 4_000, width: 100 })).toEqual(["size", "weight"]);
    const [, size, weight] = checkPhoto({ ...good, width: 700, height: 900, bytes: 80_000 }, rule);
    expect(size.text).toMatch(/700 × 900.*350 × 450/);
    expect(weight.text).toMatch(/80 KB.*20.*50 KB/);
  });
  it("uses the same limits as Photo for forms, at the very edge", () => {
    expect(failed({ bytes: 50_000 })).toEqual([]);
    expect(failed({ bytes: 50_001 })).toEqual(["weight"]);
    expect(failed({ bytes: 20_480 })).toEqual([]);
    expect(failed({ bytes: 20_479 })).toEqual(["weight"]);
    expect(checkPhoto({ ...good, bytes: 1 }, { ...rule, minKB: 0 })[2].ok).toBe(true);
  });
});
