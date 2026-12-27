import { describe, it, expect } from "vitest";
import { cardLines, cardProblem, cardSizes, cardSheet } from "../../apps/web/src/lib/visiting-cards";

describe("visiting cards", () => {
  it("lists only what was typed, in reading order", () => {
    expect(cardLines({ name: " Ravi Kumar ", work: "Photographer", shop: "Kumar Studio", phone: "98765 43210", phone2: " ", email: "ravi@example.com", website: "", address: "12 MG Road\n\n Pune " }))
      .toEqual({ name: "Ravi Kumar", work: "Photographer", shop: "Kumar Studio", contact: ["98765 43210", "ravi@example.com", "12 MG Road, Pune"] });
    expect(cardLines({ shop: "कुमार स्टूडियो", phone: "98765 43210", phone2: "91234 56789" }).contact).toEqual(["98765 43210 / 91234 56789"]);
  });
  it("needs a name or shop before printing", () => {
    expect(cardProblem({ phone: "98765 43210" })).toMatch(/name.*shop/i);
    expect(cardProblem({ shop: "Kumar Studio" })).toBe("");
    expect(cardProblem({ name: "Ravi" })).toBe("");
  });
  it("fills A4 with cards that touch, so one cut serves two cards", () => {
    expect(cardSizes.map(({ id }) => id)).toEqual(["89x51", "90x54"]);
    for (const size of cardSizes) {
      const sheet = cardSheet(size);
      expect(sheet).toHaveLength(10);
      expect(sheet[1].x - sheet[0].x).toBeCloseTo(size.width);
      expect(sheet[2].y - sheet[0].y).toBeCloseTo(size.height);
      expect(sheet[0].x).toBeCloseTo((210 - 2 * size.width) / 2);
      expect(sheet[0].y).toBeCloseTo((297 - 5 * size.height) / 2);
    }
  });
});
