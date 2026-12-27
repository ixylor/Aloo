import { describe, it, expect } from "vitest";
import { rateGroups } from "../../apps/web/src/lib/rate-list";

describe("shop rate list", () => {
  it("reads an item and its price from each line, however they are separated", () => {
    expect(rateGroups("Photocopy A4 2\nColour print - ₹10\nLamination, Rs. 30\nPassport photo\t50.5\nPAN card form : 1,250/-")).toEqual([
      { title: "", rows: [["Photocopy A4", "₹2"], ["Colour print", "₹10"], ["Lamination", "₹30"], ["Passport photo", "₹50.50"], ["PAN card form", "₹1,250"]] },
    ]);
  });
  it("keeps what comes after the price, ranges, and Hindi", () => {
    expect(rateGroups("Typing 20 per page\nScan 5/page\nOnline form 50-100\nफोटो कॉपी 2 रुपये")[0].rows)
      .toEqual([["Typing", "₹20 per page"], ["Scan", "₹5/page"], ["Online form", "₹50-100"], ["फोटो कॉपी", "₹2"]]);
  });
  it("turns a line without a price into a heading, and never loses a line", () => {
    expect(rateGroups("Printing\nA4 black 2\n\nForms\nAsk at the counter\nPAN 107")).toEqual([
      { title: "Printing", rows: [["A4 black", "₹2"]] },
      { title: "Forms", rows: [] },
      { title: "Ask at the counter", rows: [["PAN", "₹107"]] },
    ]);
    expect(rateGroups(" \n ")).toEqual([]);
    expect(rateGroups("500")).toEqual([{ title: "500", rows: [] }]);
  });
});
