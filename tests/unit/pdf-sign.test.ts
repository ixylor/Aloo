import { describe, it, expect } from "vitest";
import { dateText, signStamp, type SignMark } from "../../apps/web/src/lib/pdf-sign";

const sizes = [{ width: 600, height: 800 }, { width: 800, height: 600 }];
const picture = { kind: "jpeg" as const, width: 200, height: 100, components: 3 as const, bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]) };
const at = (page: number, extra: Partial<SignMark> = {}): SignMark => ({ page, x: 0.5, y: 0.25, width: 0.2, height: 0.1, kind: "picture", picture: 0, ...extra } as SignMark);
const content = (stamp: ReturnType<typeof signStamp>, page: number) => { const found = stamp.pages.find((item) => item.page === page)!; return typeof found.content === "string" ? found.content : new TextDecoder().decode(found.content as Uint8Array); };

describe("placing marks on pages", () => {
  it("puts a picture where the box is, counted from the top left of the page as shown, without stretching it", () => {
    const stamp = signStamp(sizes, [at(0)], [picture]);
    expect(stamp.pages).toHaveLength(1);
    // The box is 120 x 80 points from (300, 200 down); a 2:1 picture is 120 x 60, centred in it: 800 - 200 - 80 + 10 = 530 up.
    expect(content(stamp, 0)).toMatch(/120 0 0 60 300 530 cm/);
  });
  it("keeps marks in order on each page and shares one picture between pages", () => {
    const stamp = signStamp(sizes, [at(1), at(0), at(1, { x: 0.1 })], [picture]);
    expect(stamp.pages.map((item) => item.page)).toEqual([0, 1]);
    expect(stamp.pictures).toHaveLength(1);
    expect(content(stamp, 1).match(/ cm/g)).toHaveLength(2);
  });
  it("draws a tick and a cross as lines, not letters", () => {
    for (const kind of ["tick", "cross"] as const) { const text = content(signStamp(sizes, [at(0, { kind, colour: "#151515" })], []), 0); expect(text).toMatch(/ m\n?/); expect(text).toMatch(/ l/); expect(text).not.toMatch(/Tj/); }
  });
  it("refuses marks that are not on a page", () => {
    for (const bad of [at(2), at(-1), at(0, { x: NaN }), at(0, { width: 0 }), at(0, { x: 0.95 }), at(0, { picture: 4 })]) expect(() => signStamp(sizes, [bad], [picture])).toThrow();
    expect(() => signStamp(sizes, [], [picture])).toThrow(/add/i);
  });
});

describe("dates", () => { it("writes the Indian order", () => { expect(dateText(new Date(2026, 11, 7))).toBe("07/12/2026"); }); });
