import { describe, expect, it } from "vitest";
import { chooseJpegEncoder } from "../../apps/web/src/lib/jpeg-encoder";

describe("chooseJpegEncoder", () => {
  it("uses MozJPEG below 0.02 bytes per output pixel", () => {
    expect(chooseJpegEncoder(19_999, 1250, 800)).toBe("mozjpeg");
  });

  it("uses the browser at the threshold and when scaling reduces the pixel count", () => {
    expect(chooseJpegEncoder(20_000, 1250, 800)).toBe("browser");
    expect(chooseJpegEncoder(19_999, 625, 400)).toBe("browser");
  });
});
