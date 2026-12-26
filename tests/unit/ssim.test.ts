import { describe, it, expect } from "vitest";
import { ssim } from "../../apps/web/src/lib/ssim";

// ssim(a, b): structural similarity of two same-size RGBA images, 0..1 (1 = identical).
// Computed on luma (BT.601), 8x8 windows, standard constants (K1 .01, K2 .03, L 255).
function img(w: number, h: number, f: (x: number, y: number) => number) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const v = f(x, y), i = (y * w + x) * 4;
    data[i] = data[i + 1] = data[i + 2] = v; data[i + 3] = 255;
  }
  return { data, width: w, height: h };
}

describe("ssim", () => {
  const base = img(64, 64, (x, y) => (x * 4 + y * 2) & 255);
  it("is 1 for identical images", () => expect(ssim(base, base)).toBeCloseTo(1, 6));
  it("drops with noise, more noise drops more", () => {
    let seed = 1; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const n1 = img(64, 64, (x, y) => Math.max(0, Math.min(255, ((x * 4 + y * 2) & 255) + (rnd() - 0.5) * 20)));
    const n2 = img(64, 64, (x, y) => Math.max(0, Math.min(255, ((x * 4 + y * 2) & 255) + (rnd() - 0.5) * 80)));
    const s1 = ssim(base, n1), s2 = ssim(base, n2);
    expect(s1).toBeLessThan(1); expect(s2).toBeLessThan(s1); expect(s2).toBeGreaterThan(0);
  });
  it("rejects different sizes", () => expect(() => ssim(base, img(32, 32, () => 0))).toThrow());
});
