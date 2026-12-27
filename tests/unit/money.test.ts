import { describe, it, expect } from "vitest";
import { amountInWords, cashTotal, emi, formatRupees, gst, interest, negativeMarks, percentFromCgpa, percentFromMarks } from "../../apps/web/src/lib/money";

describe("GST", () => {
  it("adds tax to a price, or takes it out of one, and splits it", () => {
    expect(gst(1000, 18, "add")).toEqual({ base: 1000, tax: 180, total: 1180, half: 90 });
    expect(gst(1180, 18, "remove")).toEqual({ base: 1000, tax: 180, total: 1180, half: 90 });
    expect(gst(99.99, 5, "add")).toEqual({ base: 99.99, tax: 5, total: 104.99, half: 2.5 });
    expect(gst(0, 28, "add").total).toBe(0);
  });
  it("base and tax always add up to the total, to the paisa", () => {
    for (let paise = 1; paise < 200_000; paise += 379) for (const rate of [.25, 3, 5, 12, 18, 28, 40]) for (const way of ["add", "remove"] as const) {
      const { base, tax, total } = gst(paise / 100, rate, way);
      expect(Math.round(base * 100) + Math.round(tax * 100)).toBe(Math.round(total * 100));
    }
  });
});

describe("loans and interest", () => {
  it("EMI matches the standard formula", () => {
    const loan = emi(500_000, 10, 60);
    expect(loan.monthly).toBeCloseTo(10623.52, 1);
    expect(loan.total).toBeCloseTo(loan.monthly * 60, 0);
    expect(loan.interest).toBeCloseTo(loan.total - 500_000, 2);
    expect(emi(12_000, 0, 12)).toMatchObject({ monthly: 1000, interest: 0, total: 12_000 });
  });
  it("the yearly table pays the loan off exactly", () => {
    const { years } = emi(300_000, 9.5, 30);
    expect(years).toHaveLength(3);
    expect(years.at(-1)!.balance).toBe(0);
    expect(years.reduce((sum, { principal }) => sum + principal, 0)).toBeCloseTo(300_000, 1);
    for (let i = 1; i < years.length; i++) expect(years[i].balance).toBeLessThan(years[i - 1].balance);
  });
  it("simple and compound interest", () => {
    expect(interest(10_000, 8, 2, "simple")).toEqual({ interest: 1600, total: 11_600 });
    expect(interest(10_000, 8, 2, 1)).toEqual({ interest: 1664, total: 11_664 });
    expect(interest(10_000, 8, 1, 4).total).toBeCloseTo(10_824.32, 2);
  });
});

describe("marks", () => {
  it("marks to percentage", () => {
    expect(percentFromMarks([{ got: 78, of: 100 }, { got: 45, of: 50 }])).toBeCloseTo(82, 10);
    expect(() => percentFromMarks([{ got: 60, of: 50 }])).toThrow();
    expect(() => percentFromMarks([])).toThrow();
  });
  it("CGPA to percentage with a stated formula", () => {
    expect(percentFromCgpa(8.2, { multiply: 9.5 })).toBeCloseTo(77.9, 10);
    expect(percentFromCgpa(8.2, { multiply: 10 })).toBeCloseTo(82, 10);
    expect(percentFromCgpa(8.2, { multiply: 10, subtract: 7.5 })).toBeCloseTo(74.5, 10);
    expect(() => percentFromCgpa(11, { multiply: 9.5 })).toThrow();
  });
  it("negative marking", () => {
    expect(negativeMarks({ right: 60, wrong: 20, marks: 2, cut: .5 })).toEqual({ gained: 120, lost: 10, score: 110 });
    expect(negativeMarks({ right: 3, wrong: 10, marks: 1, cut: 1 / 3 }).score).toBeCloseTo(-.3333, 3);
  });
});

describe("amounts in words, the Indian way", () => {
  it("writes lakh and crore in English", () => {
    const cases: [number, string][] = [
      [0, "Zero rupees only"], [1, "One rupee only"], [15, "Fifteen rupees only"], [40, "Forty rupees only"], [101, "One hundred one rupees only"],
      [1_000, "One thousand rupees only"], [1_25_000, "One lakh twenty-five thousand rupees only"], [12_34_567, "Twelve lakh thirty-four thousand five hundred sixty-seven rupees only"],
      [1_00_00_000, "One crore rupees only"], [2_05_00_300, "Two crore five lakh three hundred rupees only"], [150_00_00_000, "One hundred fifty crore rupees only"],
      [250.5, "Two hundred fifty rupees and fifty paise only"], [.01, "Zero rupees and one paisa only"],
    ];
    for (const [amount, words] of cases) expect(amountInWords(amount, "en")).toBe(words);
  });
  it("writes Hindi", () => {
    const cases: [number, string][] = [
      [0, "शून्य रुपये मात्र"], [1, "एक रुपया मात्र"], [25, "पच्चीस रुपये मात्र"], [99, "निन्यानवे रुपये मात्र"], [500, "पाँच सौ रुपये मात्र"],
      [1_25_000, "एक लाख पच्चीस हज़ार रुपये मात्र"], [3_00_00_000, "तीन करोड़ रुपये मात्र"], [10.75, "दस रुपये और पचहत्तर पैसे मात्र"],
    ];
    for (const [amount, words] of cases) expect(amountInWords(amount, "hi")).toBe(words);
  });
  it("every number up to 99 has its own Hindi word, and nonsense is refused", () => {
    expect(new Set(Array.from({ length: 99 }, (_, i) => amountInWords(i + 1, "hi"))).size).toBe(99);
    for (const bad of [-1, NaN, Infinity, 1e15]) expect(() => amountInWords(bad, "en")).toThrow();
  });
});

describe("cash and rupee figures", () => {
  it("counts notes and coins", () => {
    expect(cashTotal({ 500: 3, 200: 1, 100: 0, 10: 7, 1: 4 })).toEqual({ total: 1774, pieces: 15 });
    expect(() => cashTotal({ 500: -1 })).toThrow();
    expect(() => cashTotal({ 500: 1.5 })).toThrow();
  });
  it("groups digits the Indian way", () => {
    expect(formatRupees(1234567.5)).toBe("₹12,34,567.50");
    expect(formatRupees(1000)).toBe("₹1,000");
    expect(formatRupees(-250)).toBe("-₹250");
  });
});
