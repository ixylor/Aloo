import { describe, it, expect } from "vitest";
import {
  ageDetails, parseDateInput, dateInputValue, convertUnit, unitCategories, generatePassword, formatNumber, makeUuids,
} from "../../apps/web/src/lib/everyday";
import { wifiText, phoneText, emailText, qrPath, qrSvg } from "../../apps/web/src/lib/qr";

describe("age details", () => {
  it("adds totals and the next birthday", () => {
    const d = ageDetails(new Date(1990, 5, 15), new Date(2026, 5, 14));
    expect(d).toMatchObject({ years: 35, months: 11, days: 30, totalDays: 13148, totalWeeks: 1878 });
    expect(d.nextBirthday.daysAway).toBe(1);
    expect(d.nextBirthday.turning).toBe(36);
    expect(dateInputValue(d.nextBirthday.date)).toBe("2026-06-15");
  });
  it("says 0 days on the birthday itself", () => {
    const d = ageDetails(new Date(1990, 5, 15), new Date(2026, 5, 15));
    expect(d.nextBirthday).toMatchObject({ daysAway: 0, turning: 36 });
  });
  it("moves to next year once the birthday has passed", () => {
    const d = ageDetails(new Date(2000, 0, 1), new Date(2026, 11, 26));
    expect(dateInputValue(d.nextBirthday.date)).toBe("2027-01-01");
    expect(d.nextBirthday.daysAway).toBe(6);
    expect(d.nextBirthday.turning).toBe(27);
  });
  it("uses 28 February for 29 February birthdays in other years", () => {
    const d = ageDetails(new Date(2000, 1, 29), new Date(2027, 0, 10));
    expect(dateInputValue(d.nextBirthday.date)).toBe("2027-02-28");
    expect(dateInputValue(ageDetails(new Date(2000, 1, 29), new Date(2027, 11, 1)).nextBirthday.date)).toBe("2028-02-29");
  });
  it("rejects a date before birth", () => {
    expect(() => ageDetails(new Date(2020, 0, 2), new Date(2020, 0, 1))).toThrow();
  });
});

describe("date inputs", () => {
  it("reads and writes YYYY-MM-DD as local dates", () => {
    const d = parseDateInput("2026-06-14")!;
    expect([d.getFullYear(), d.getMonth(), d.getDate()]).toEqual([2026, 5, 14]);
    expect(dateInputValue(d)).toBe("2026-06-14");
    expect(dateInputValue(parseDateInput("0050-03-01")!)).toBe("0050-03-01");
  });
  it("rejects empty and impossible dates", () => {
    expect(parseDateInput("")).toBeNull();
    expect(parseDateInput("2026-02-30")).toBeNull();
    expect(parseDateInput("14/06/2026")).toBeNull();
  });
});

describe("more units", () => {
  it("converts area, volume, speed and time", () => {
    expect(convertUnit(1, "ha", "m2")).toBeCloseTo(10_000);
    expect(convertUnit(1, "ac", "ft2")).toBeCloseTo(43_560, 6);
    expect(convertUnit(1, "gal", "l")).toBeCloseTo(3.785411784);
    expect(convertUnit(1, "ukgal", "l")).toBeCloseTo(4.54609);
    expect(convertUnit(16, "tbsp", "cup")).toBeCloseTo(1);
    expect(convertUnit(100, "kmh", "mps")).toBeCloseTo(27.7778, 4);
    expect(convertUnit(60, "mph", "kmh")).toBeCloseTo(96.56064);
    expect(convertUnit(1, "kn", "kmh")).toBeCloseTo(1.852);
    expect(convertUnit(1, "d", "min")).toBe(1440);
    expect(convertUnit(1, "wk", "h")).toBe(168);
    expect(convertUnit(0, "k", "c")).toBeCloseTo(-273.15);
    expect(convertUnit(1, "gb", "mb")).toBe(1024);
    expect(() => convertUnit(1, "l", "m2")).toThrow();
  });
  it("lists only units that convert within their category, with unique ids", () => {
    const ids = unitCategories.flatMap((c) => c.units.map(([id]) => id));
    expect(new Set(ids).size).toBe(ids.length);
    for (const category of unitCategories) {
      expect(category.units.length).toBeGreaterThanOrEqual(2);
      for (const [a] of category.units) for (const [b] of category.units) expect(Number.isFinite(convertUnit(1, a, b))).toBe(true);
    }
    expect(unitCategories.map((c) => c.id)).toEqual(["length", "mass", "temperature", "area", "volume", "speed", "data", "time"]);
  });
});

describe("password look-alikes", () => {
  it("leaves out I l 1 O 0 o when asked", () => {
    for (let i = 0; i < 50; i++) {
      const p = generatePassword({ length: 64, lower: true, upper: true, digits: true, symbols: true, avoidLookAlike: true });
      expect(p).toHaveLength(64);
      expect(p).not.toMatch(/[Il1O0o]/);
    }
  });
});

describe("number formatting", () => {
  it("shows plain numbers", () => {
    expect(formatNumber(30, "en")).toBe("30");
    expect(formatNumber(0.1 + 0.2, "en")).toBe("0.3");
    expect(formatNumber(212.00000000000003, "en")).toBe("212");
    expect(formatNumber(-20, "en")).toBe("-20");
    expect(formatNumber(-0, "en")).toBe("0");
    expect(formatNumber(1234567.5, "en")).toBe("1,234,567.5");
    expect(formatNumber(NaN)).toBe("–");
    expect(formatNumber(Infinity)).toBe("–");
    expect(formatNumber(1.5e20)).toBe("1.5 × 10^20");
    expect(formatNumber(2e-9)).toBe("2 × 10^-9");
  });
});

describe("UUIDs", () => {
  it("makes version 4 IDs in the chosen style", () => {
    const ids = makeUuids(500);
    expect(new Set(ids).size).toBe(500);
    for (const id of ids) expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(makeUuids(1, { upper: true, hyphens: false })[0]).toMatch(/^[0-9A-F]{12}4[0-9A-F]{3}[89AB][0-9A-F]{15}$/);
    expect(() => makeUuids(0)).toThrow();
    expect(() => makeUuids(1001)).toThrow();
    expect(() => makeUuids(1.5)).toThrow();
  });
});

describe("QR content", () => {
  it("builds Wi-Fi text with escaping", () => {
    expect(wifiText("Home", "pa;ss", "WPA")).toBe("WIFI:T:WPA;S:Home;P:pa\\;ss;;");
    expect(wifiText('My "Net":1,2\\', "", "nopass")).toBe('WIFI:T:nopass;S:My \\"Net\\"\\:1\\,2\\\\;;');
    expect(wifiText("Office", "x", "WEP", true)).toBe("WIFI:T:WEP;S:Office;P:x;H:true;;");
  });
  it("builds phone and email links", () => {
    expect(phoneText(" +91 98765-43210 ")).toBe("tel:+919876543210");
    expect(phoneText("abc")).toBe("");
    expect(emailText("a@example.com")).toBe("mailto:a@example.com");
    expect(emailText("a@example.com", "Hi there", "Line 1\nA&B")).toBe("mailto:a@example.com?subject=Hi%20there&body=Line%201%0AA%26B");
    expect(emailText("  ")).toBe("");
  });
  it("draws runs of dark modules as one path per run", () => {
    expect(qrPath(2, [1, 1, 0, 1], 0)).toBe("M0 0h2v1h-2zM1 1h1v1h-1z");
    const svg = qrSvg(2, [1, 0, 0, 1], 4);
    expect(svg).toContain('viewBox="0 0 10 10"');
    expect(svg).toContain("M4 4h1v1h-1zM5 5h1v1h-1z");
  });
});
