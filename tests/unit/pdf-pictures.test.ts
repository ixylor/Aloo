import { describe, it, expect } from "vitest";
import { encodePng, withAlpha } from "../../apps/web/src/lib/png";
import { decodePng } from "./png-reader";
import { pictureNames, planPictures, skippedSummary } from "../../apps/web/src/lib/pdf-pictures";
import type { SavedPicture } from "../../engines/pdfedit/js/pdfedit";

const picture = (index: number, more: Partial<SavedPicture>): SavedPicture => ({
  index, kind: "pixels", width: 100, height: 80, components: 3, storedBytes: 10, skipped: null,
  hasMask: false, maskWidth: 0, maskHeight: 0, page: 1, ...more,
});

describe("PNG writer", () => {
  it("writes gray, gray + alpha, RGB and RGBA pictures that read back exactly", async () => {
    for (const channels of [1, 2, 3, 4] as const) {
      const width = 37, height = 23;
      const pixels = new Uint8Array(width * height * channels).map((_, i) => (i * 7 + (i >> 5)) & 255);
      const png = new Uint8Array(await (await encodePng(pixels, width, height, channels)).arrayBuffer());
      const decoded = decodePng(png);
      expect(decoded).toMatchObject({ width, height, channels, type: { 1: 0, 2: 4, 3: 2, 4: 6 }[channels] });
      expect(decoded.pixels).toEqual(pixels);
    }
  });

  it("refuses data that does not fill the picture", async () => {
    await expect(encodePng(new Uint8Array(5), 2, 2, 3)).rejects.toThrow();
    await expect(encodePng(new Uint8Array(5), 0, 2, 1)).rejects.toThrow();
  });

  it("adds a mask as alpha, stretching a mask of another size", () => {
    const rgb = new Uint8Array([255, 0, 0, 0, 255, 0, 0, 0, 255, 9, 9, 9]);
    expect([...withAlpha(rgb, 2, 2, 3, new Uint8Array([10, 20, 30, 40]), 2, 2)]).toEqual(
      [255, 0, 0, 10, 0, 255, 0, 20, 0, 0, 255, 30, 9, 9, 9, 40]);
    expect([...withAlpha(new Uint8Array([1, 2, 3, 4]), 2, 2, 1, new Uint8Array([77]), 1, 1)]).toEqual([1, 77, 2, 77, 3, 77, 4, 77]);
  });
});

describe("Save pictures from a PDF: plans, names and plain notes", () => {
  const pictures = [
    picture(0, { page: 1, kind: "jpeg" }),
    picture(1, { page: 1, width: 8, height: 300 }),
    picture(2, { page: 2 }),
    picture(3, { page: 3, kind: null, skipped: "cmyk" }),
    picture(4, { page: 5, kind: null, skipped: "cmyk" }),
    picture(5, { page: 5, kind: null, skipped: "jpeg2000" }),
  ];

  it("leaves out tiny pictures unless asked, and lists the ones that can't be read", () => {
    const plan = planPictures(pictures, false);
    expect(plan.save.map((p) => p.index)).toEqual([0, 2]);
    expect(plan.tiny).toBe(1);
    expect(plan.skipped.map((p) => p.index)).toEqual([3, 4, 5]);
    expect(planPictures(pictures, true).save.map((p) => p.index)).toEqual([0, 1, 2]);
  });

  it("names files by page, .jpg for JPEGs and .png for the rest", () => {
    expect(pictureNames("report", pictures.slice(0, 3))).toEqual(["report-page-1-1.jpg", "report-page-1-2.png", "report-page-2-1.png"]);
  });

  it("says why pictures were skipped, in plain words", () => {
    expect(skippedSummary([])).toBe("");
    expect(skippedSummary(planPictures(pictures, false).skipped)).toBe(
      "3 pictures were skipped: 2 in print colours (CMYK), which can't be converted here yet (pages 3, 5); " +
      "1 in JPEG 2000 format, which can't be read here yet (page 5).");
  });
});
