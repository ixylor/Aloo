import { describe, it, expect } from "vitest";
import { contrast, contrastRatio, formatColor, parseColor, type Rgb } from "../../apps/web/src/lib/color";

const rgb = (text: string) => parseColor(text)?.rgb;
const hex = (text: string) => formatColor(rgb(text)!).hex;

describe("reading colours", () => {
  it("reads every way of writing the same colour", () => {
    const expected = { r: 51, g: 102, b: 153 };
    for (const text of [
      "#336699", "336699", "#369", "369", " #336699 ", "rgb(51, 102, 153)", "rgb(51 102 153)", "RGB(20%, 40%, 60%)", "51, 102, 153",
      "hsl(210, 50%, 40%)", "hsl(210 50% 40%)", "hsl(210deg 50% 40%)", "hsl(-150 50% 40%)", "hsl(570 50% 40%)",
    ]) expect(rgb(text), text).toEqual(expected);
    // Whole percentages of ink land within one step of the original.
    for (const text of ["cmyk(67%, 33%, 0%, 40%)", "cmyk(67 33 0 40)"]) expect(rgb(text), text).toEqual({ r: 50, g: 103, b: 153 });
  });

  it("reads OKLCH", () => {
    expect(rgb("oklch(100% 0 0)")).toEqual({ r: 255, g: 255, b: 255 });
    expect(rgb("oklch(0 0 0)")).toEqual({ r: 0, g: 0, b: 0 });
    const red = rgb("oklch(0.628 0.2577 29.23)")!;
    expect(red.r).toBeGreaterThanOrEqual(253);
    expect(red.g).toBeLessThanOrEqual(6);
    expect(red.b).toBeLessThanOrEqual(6);
  });

  it("uses the closest screen colour, and says so, when OKLCH goes past what screens show", () => {
    const vivid = parseColor("oklch(70% 0.4 150)")!;
    expect(vivid.adjusted).toBe(true);
    // Less vivid, but still about as light and still green.
    const [, light, , hue] = formatColor(vivid.rgb).oklch.match(/oklch\(([\d.]+)% ([\d.]+) ([\d.]+)\)/)!.map(Number);
    expect(Math.abs(light - 70)).toBeLessThan(2);
    expect(Math.abs(hue - 150)).toBeLessThan(5);
    expect(parseColor("#00ff00")!.adjusted).toBe(false);
    for (const text of ["#ff0000", "#00ff00", "#0000ff", "#ffff00", "#ffffff"]) {
      expect(parseColor(formatColor(rgb(text)!).oklch)!.adjusted, text).toBe(false);
    }
  });

  it("refuses anything else", () => {
    for (const text of ["", "#12", "#12345", "#ggg", "rgb(1, 2)", "rgb(300, 0, 0)", "rgb(-1, 0, 0)", "hsl(10, 50, 200%)", "cmyk(1,2,3)",
      "cmyk(101%, 0%, 0%, 0%)", "oklch(50%)", "oklch(50% -0.1 20)", "hello", "rgb(1,2,3", "url(x)", "rgb(1 2 3 4 5)", "NaN, 1, 2"]) {
      expect(parseColor(text), text).toBeNull();
    }
  });
});

describe("writing colours", () => {
  it("writes known values", () => {
    expect(formatColor({ r: 51, g: 102, b: 153 })).toMatchObject({
      hex: "#336699", rgb: "rgb(51, 102, 153)", hsl: "hsl(210, 50%, 40%)", cmyk: "cmyk(67%, 33%, 0%, 40%)",
    });
    expect(formatColor({ r: 0, g: 0, b: 0 })).toMatchObject({ hex: "#000000", hsl: "hsl(0, 0%, 0%)", cmyk: "cmyk(0%, 0%, 0%, 100%)", oklch: "oklch(0% 0 0)" });
    expect(formatColor({ r: 255, g: 255, b: 255 })).toMatchObject({ hsl: "hsl(0, 0%, 100%)", cmyk: "cmyk(0%, 0%, 0%, 0%)", oklch: "oklch(100% 0 0)" });
    const [, l, c, h] = formatColor({ r: 255, g: 0, b: 0 }).oklch.match(/oklch\(([\d.]+)% ([\d.]+) ([\d.]+)\)/)!.map(Number);
    expect(l).toBeCloseTo(62.8, 1);
    expect(c).toBeCloseTo(0.2577, 3);
    expect(h).toBeCloseTo(29.23, 1);
  });

  it("HEX, RGB and OKLCH come back as exactly the same colour; HSL and CMYK stay close", () => {
    const steps = [0, 1, 37, 90, 128, 200, 254, 255];
    for (const r of steps) for (const g of steps) for (const b of steps) {
      const color: Rgb = { r, g, b };
      const text = formatColor(color);
      expect(rgb(text.hex)).toEqual(color);
      expect(rgb(text.rgb)).toEqual(color);
      expect(rgb(text.oklch), text.oklch).toEqual(color);
      for (const near of [rgb(text.hsl)!, rgb(text.cmyk)!]) {
        for (const part of ["r", "g", "b"] as const) expect(Math.abs(near[part] - color[part])).toBeLessThanOrEqual(5);
      }
    }
  });

  it("writes OKLCH short enough to read, and it still comes back exactly", () => {
    for (let r = 0; r <= 255; r += 15) for (let g = 0; g <= 255; g += 15) for (let b = 0; b <= 255; b += 15) {
      const text = formatColor({ r, g, b }).oklch;
      expect(text).toMatch(/^oklch\(\d{1,3}(\.\d{1,2})?% \d(\.\d{1,5})? \d{1,3}(\.\d{1,2})?\)$/);
      expect(parseColor(text), text).toEqual({ rgb: { r, g, b }, adjusted: false });
    }
  });

  it("never writes a hue of 360", () => {
    expect(formatColor({ r: 255, g: 0, b: 1 }).hsl).toBe("hsl(0, 100%, 50%)");
  });
});

describe("contrast", () => {
  const white = { r: 255, g: 255, b: 255 };
  it("matches the published ratios", () => {
    expect(contrastRatio(white, { r: 0, g: 0, b: 0 })).toBeCloseTo(21, 5);
    expect(contrastRatio(white, white)).toBe(1);
    expect(contrastRatio(rgb("#767676")!, white)).toBeCloseTo(4.54, 2);
    expect(contrastRatio(white, rgb("#777777")!)).toBeCloseTo(4.48, 2);
  });

  it("rates text sizes, and never rounds a fail up to a pass", () => {
    expect(contrast(rgb("#777777")!, white)).toEqual({ ratio: "4.47", normalAA: false, normalAAA: false, largeAA: true, largeAAA: false });
    expect(contrast(rgb("#767676")!, white)).toMatchObject({ ratio: "4.54", normalAA: true, normalAAA: false, largeAAA: true });
    expect(contrast(rgb("#000")!, white)).toEqual({ ratio: "21.00", normalAA: true, normalAAA: true, largeAA: true, largeAAA: true });
  });
});

it("hex is always lowercase with six digits", () => {
  expect(hex("#ABC")).toBe("#aabbcc");
  expect(hex("rgb(1, 2, 3)")).toBe("#010203");
});
